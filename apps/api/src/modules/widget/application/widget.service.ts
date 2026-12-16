import {
  ENTITLEMENT_SERVICE,
  type EntitlementServicePort,
} from '../../../common/billing/entitlement.port';
import { TenantContext } from '../../../common/tenancy/tenant-context.util';
import { WorkspacesService } from '../../workspaces';
import { Inject, Injectable } from '@nestjs/common';
import {
  WIDGET_SESSION_TTL_SECONDS,
  type CreateWidgetSessionRequest,
  type PatchWidgetContactRequest,
  type WidgetListMessagesQuery,
  type WidgetMessageResponse,
  type WidgetOfflineMessageRequest,
  type WidgetProactiveValidateRequest,
  type WidgetProactiveValidateResponse,
  type WidgetSendMessageRequest,
  type WidgetSessionResponse,
} from '@kconnect/shared';
import { signWidgetSessionToken } from '../../../common/auth/widget-session-token.util';
import { AppConfigService } from '../../../common/config/app-config.service';
import { AppError } from '../../../common/errors/app-error.util';
import { MAIL_PORT, type MailPort } from '../../../common/mail/mail.port';
import { renderNotificationEmail } from '../../../common/mail/mail-templates.util';
import { ChannelsService, resolvePreChatTopicCategoryId, type ChannelEntity } from '../../channels';
import { CONTACT_REPOSITORY, ContactsService, type ContactRepository } from '../../contacts';
import { FilesService, type UploadedFilePayload } from '../../files';
import { ChannelAvailabilityService } from '../../settings';
import {
  MessagesService,
  TICKET_REPOSITORY,
  TicketsService,
  type TicketMessageEntity,
  type TicketRepository,
} from '../../tickets';

export interface WidgetSessionContext {
  contactId: string;
  channelId: string;
  visitorId: string;
  channel: ChannelEntity;
}

export interface WidgetRequestMeta {
  onAllowedOrigin?: (origin: string | null) => void;
  origin?: string | null;
  rawIp?: string | null;
  userAgent?: string | null;
  headerCountry?: string | null;
}

function presentWidgetMessage(msg: TicketMessageEntity): WidgetMessageResponse {
  return {
    id: msg.id,
    ticket_id: msg.ticketId,
    sender_type: msg.senderType,
    type: msg.type,
    content: msg.content,
    attachment_ids: msg.attachmentIds,
    client_message_id: msg.clientMessageId,
    delivery_status: msg.deliveryStatus,
    created_at: msg.createdAt.toISOString(),
  };
}

@Injectable()
export class WidgetService {
  private readonly proactiveImpressions = new Map<
    string,
    { count: number; lastShownAtMs: number }
  >();

  constructor(
    private readonly workspaces: WorkspacesService,
    private readonly channelsService: ChannelsService,
    private readonly contactsService: ContactsService,
    @Inject(CONTACT_REPOSITORY)
    private readonly contactRepo: ContactRepository,
    @Inject(TICKET_REPOSITORY)
    private readonly ticketRepo: TicketRepository,
    private readonly ticketsService: TicketsService,
    private readonly messagesService: MessagesService,
    private readonly filesService: FilesService,
    private readonly availabilityService: ChannelAvailabilityService,
    @Inject(MAIL_PORT)
    private readonly mailPort: MailPort,
    @Inject(ENTITLEMENT_SERVICE) private readonly entitlements: EntitlementServicePort,
    private readonly config: AppConfigService,
  ) {}

  async createSession(
    input: CreateWidgetSessionRequest,
    meta: WidgetRequestMeta,
  ): Promise<{ response: WidgetSessionResponse; allowedOrigin: string | null }> {
    const { channel, tenant } = await this.workspaces.resolveWidgetChannel(
      input.channel_token,
      undefined,
      meta,
    );
    const create = () => this.openSession(channel, input, meta);
    return tenant ? TenantContext.run(tenant, create) : create();
  }

  private async openSession(
    channel: ChannelEntity,
    input: CreateWidgetSessionRequest,
    meta: WidgetRequestMeta,
  ): Promise<{ response: WidgetSessionResponse; allowedOrigin: string | null }> {
    const origin = meta.origin?.trim() || null;

    const identitySecret = this.channelsService.decryptIdentitySecret(channel);
    const contact = await this.contactsService.resolveVisitorSession({
      visitorId: input.visitor_id,
      context: {
        page_url: input.page?.url,
        referrer: input.page?.referrer,
        user_agent: meta.userAgent ?? undefined,
        language: input.language,
      },
      rawIp: meta.rawIp ?? null,
      headerCountry: meta.headerCountry ?? null,
      identity: input.identity,
      identitySecret,
      isIdentityVerificationRequired: channel.isIdentityVerificationRequired,
    });

    const [availability, activeTicket] = await Promise.all([
      this.availabilityService.evaluate(channel.defaultTeamId),
      this.ticketRepo.findLatestActiveByContactAndChannel(contact.id, channel.id),
    ]);

    const atQuota =
      !activeTicket && TenantContext.get() && !(await this.entitlements.canCreateTicket());
    const sessionToken = signWidgetSessionToken(
      {
        contactId: contact.id,
        channelId: channel.id,
        channelToken: channel.publicToken,
        visitorId: input.visitor_id,
      },
      this.config.get('JWT_ACCESS_SECRET'),
      WIDGET_SESSION_TTL_SECONDS,
    );

    return {
      allowedOrigin: origin,
      response: {
        session_token: sessionToken,
        expires_in: WIDGET_SESSION_TTL_SECONDS,
        contact: {
          id: contact.id,
          name: contact.name,
          email: contact.email,
          is_identity_verified: contact.isIdentityVerified,
        },
        channel: {
          id: channel.id,
          name: channel.name,
          widget_settings: channel.widgetSettings,
          is_online: availability.isOnline && !atQuota,
          ...(atQuota ? { offline_reason: 'quota_exceeded' as const } : {}),
        },
        ticket: activeTicket
          ? {
              id: activeTicket.id,
              code: activeTicket.code,
              status: activeTicket.status,
              unread_contact_count: activeTicket.unreadContactCount,
            }
          : null,
        unread_count: activeTicket?.unreadContactCount ?? 0,
      },
    };
  }

  async updateContact(
    session: WidgetSessionContext,
    input: PatchWidgetContactRequest,
  ): Promise<{ id: string; name: string | null; email: string | null; phone: string | null }> {
    // Honeypot triggered -> silently ignore bot submission (FR-CLS-003 / docs/11-security.md §9)
    if (input.website && input.website.trim().length > 0) {
      return {
        id: session.contactId,
        name: null,
        email: null,
        phone: null,
      };
    }

    const existing = await this.contactRepo.findById(session.contactId);
    if (!existing) {
      throw new AppError('contact_not_found', 'Contact not found');
    }

    const updated = await this.contactRepo.update(existing.id, {
      ...(input.name !== undefined ? { name: input.name } : {}),
      ...(input.email !== undefined ? { email: input.email.toLowerCase() } : {}),
      ...(input.phone !== undefined ? { phone: input.phone } : {}),
      ...(input.attributes !== undefined
        ? { customFields: { ...existing.customFields, ...input.attributes } }
        : {}),
      lastSeenAt: new Date(),
    });
    const finalContact = updated ?? existing;
    return {
      id: finalContact.id,
      name: finalContact.name,
      email: finalContact.email,
      phone: finalContact.phone,
    };
  }

  async getCurrentTicket(
    session: WidgetSessionContext,
    query: WidgetListMessagesQuery,
  ): Promise<{
    ticket: { id: string; code: string; status: string; unread_contact_count: number } | null;
    messages: WidgetMessageResponse[];
    next_cursor: string | null;
    has_more: boolean;
  }> {
    const ticket = await this.ticketRepo.findLatestActiveByContactAndChannel(
      session.contactId,
      session.channelId,
    );
    if (!ticket) {
      return { ticket: null, messages: [], next_cursor: null, has_more: false };
    }

    const page = await this.messagesService.listMessagesForContact(session.contactId, ticket.id, {
      cursor: query.cursor,
      afterId: query.after_id,
      limit: query.limit,
    });

    return {
      ticket: {
        id: ticket.id,
        code: ticket.code,
        status: ticket.status,
        unread_contact_count: ticket.unreadContactCount,
      },
      messages: page.items.map(presentWidgetMessage),
      next_cursor: page.nextCursor,
      has_more: page.hasMore,
    };
  }

  async listCurrentMessages(
    session: WidgetSessionContext,
    query: WidgetListMessagesQuery,
  ): Promise<{
    items: WidgetMessageResponse[];
    nextCursor: string | null;
    hasMore: boolean;
  }> {
    const ticket = await this.ticketRepo.findLatestActiveByContactAndChannel(
      session.contactId,
      session.channelId,
    );
    if (!ticket) {
      return { items: [], nextCursor: null, hasMore: false };
    }

    const page = await this.messagesService.listMessagesForContact(session.contactId, ticket.id, {
      cursor: query.cursor,
      afterId: query.after_id,
      limit: query.limit,
    });

    return {
      items: page.items.map(presentWidgetMessage),
      nextCursor: page.nextCursor,
      hasMore: page.hasMore,
    };
  }

  async sendMessage(
    session: WidgetSessionContext,
    input: WidgetSendMessageRequest,
  ): Promise<{
    message: WidgetMessageResponse;
    ticket: { id: string; code: string; status: string };
    isDuplicate: boolean;
  }> {
    // FR-CON-005 & FR-CLS-003: blocked contact or honeypot bot messages silently rejected
    const contact = await this.contactRepo.findById(session.contactId);
    const isHoneypotTriggered = Boolean(input.website && input.website.trim().length > 0);
    if (contact?.isBlocked || isHoneypotTriggered) {
      const nowIso = new Date().toISOString();
      return {
        message: {
          id: '000000000000000000000000',
          ticket_id: '000000000000000000000000',
          sender_type: 'contact',
          type: 'text',
          content: input.content,
          attachment_ids: [],
          client_message_id: input.client_message_id ?? null,
          delivery_status: 'sent',
          created_at: nowIso,
        },
        ticket: {
          id: '000000000000000000000000',
          code: 'KC-000000',
          status: 'open',
        },
        isDuplicate: false,
      };
    }

    const preChatForm = session.channel.widgetSettings.pre_chat_form;
    if (preChatForm.is_enabled && input.topic) {
      const topicField = preChatForm.fields.find((f) => f.key === 'topic');
      const allowedOptions = topicField?.options ?? [];
      const mappedKeys = Object.keys(preChatForm.topic_category_map ?? {});
      const allowedTopics = new Set(
        [...allowedOptions, ...mappedKeys].map((t) => t.trim().toLowerCase()),
      );
      if (allowedTopics.size > 0 && !allowedTopics.has(input.topic.trim().toLowerCase())) {
        throw new AppError('validation_failed', 'Selected topic is not allowed for this channel', [
          { field: 'topic', issue: 'must match one of the configured pre-chat topics' },
        ]);
      }
    }

    const categoryId = resolvePreChatTopicCategoryId(
      session.channel,
      input.topic,
      input.category_id,
    );

    const result = await this.messagesService.sendMessageAsContact({
      contactId: session.contactId,
      channelId: session.channelId,
      content: input.content,
      attachmentIds: input.attachment_ids,
      clientMessageId: input.client_message_id ?? null,
      categoryId,
      customFields: input.custom_fields,
    });

    return {
      message: presentWidgetMessage(result.message),
      ticket: {
        id: result.ticket.id,
        code: result.ticket.code,
        status: result.ticket.status,
      },
      isDuplicate: result.isDuplicate,
    };
  }

  async markRead(
    session: WidgetSessionContext,
    upToMessageId: string,
  ): Promise<{ marked_count: number; unread_count: number }> {
    const ticket = await this.ticketRepo.findLatestActiveByContactAndChannel(
      session.contactId,
      session.channelId,
    );
    if (!ticket) {
      return { marked_count: 0, unread_count: 0 };
    }
    const res = await this.messagesService.markReadByContact(
      session.contactId,
      ticket.id,
      upToMessageId,
    );
    return {
      marked_count: res.marked_count,
      unread_count: res.unread_count,
    };
  }

  async submitOfflineMessage(
    session: WidgetSessionContext,
    input: WidgetOfflineMessageRequest,
  ): Promise<{ accepted: true; ticket: { id: string; code: string; status: string } | null }> {
    // Honeypot triggered -> silently accept without creating spam ticket (docs/11-security.md §9)
    if (input.website && input.website.trim().length > 0) {
      return { accepted: true, ticket: null };
    }

    const contact = await this.contactRepo.findById(session.contactId);
    if (!contact) {
      throw new AppError('contact_not_found', 'Contact not found');
    }
    if (contact.isBlocked) {
      return { accepted: true, ticket: null };
    }

    await this.contactRepo.update(contact.id, {
      name: input.name,
      email: input.email.toLowerCase(),
      lastSeenAt: new Date(),
    });

    const categoryId = resolvePreChatTopicCategoryId(session.channel, input.topic, null);

    const created = await this.ticketsService.createTicketForVisitor({
      contactId: contact.id,
      channelId: session.channelId,
      message: input.message,
      categoryId,
      customFields: { ...(input.custom_fields ?? {}), submitted_offline: true },
    });

    const locale = contact.locale?.startsWith('en') ? 'en' : 'vi';
    const rendered = renderNotificationEmail('offline_confirmation', locale, {
      recipientName: input.name,
      ticketCode: created.ticket.code,
      preview: input.message.slice(0, 180),
    });

    try {
      await this.mailPort.send({
        to: input.email,
        subject: rendered.subject,
        text: rendered.text,
        html: rendered.html,
      });
    } catch {
      // Non-fatal: ticket is already persisted
    }

    return {
      accepted: true,
      ticket: {
        id: created.ticket.id,
        code: created.ticket.code,
        status: created.ticket.status,
      },
    };
  }

  async uploadFile(session: WidgetSessionContext, file: UploadedFilePayload) {
    return this.filesService.uploadForContact(session.contactId, file);
  }

  async validateProactiveTrigger(
    session: WidgetSessionContext,
    input: WidgetProactiveValidateRequest,
  ): Promise<WidgetProactiveValidateResponse> {
    const triggers = session.channel.widgetSettings.proactive_triggers ?? [];
    const rule = triggers.find((t) => t.id === input.trigger_id);
    if (!rule || !rule.is_active) {
      return {
        allowed: false,
        trigger_id: input.trigger_id,
        message: null,
        reason: 'trigger_not_found_or_inactive',
      };
    }

    const availability = await this.availabilityService.evaluate(session.channel.defaultTeamId);
    if (!availability.isOnline) {
      return {
        allowed: false,
        trigger_id: rule.id,
        message: null,
        reason: 'channel_offline',
      };
    }

    if (
      rule.url_contains &&
      !input.page_url.toLowerCase().includes(rule.url_contains.toLowerCase())
    ) {
      return {
        allowed: false,
        trigger_id: rule.id,
        message: null,
        reason: 'url_mismatch',
      };
    }

    const contact = await this.contactRepo.findById(session.contactId);
    if (!contact || contact.isBlocked) {
      return {
        allowed: false,
        trigger_id: rule.id,
        message: null,
        reason: 'contact_ineligible',
      };
    }

    if (rule.returning_visitor_only && contact.ticketCount === 0) {
      return {
        allowed: false,
        trigger_id: rule.id,
        message: null,
        reason: 'not_returning_visitor',
      };
    }

    const key = `${session.contactId}:${rule.id}`;
    const nowMs = Date.now();
    const record = this.proactiveImpressions.get(key);
    if (record) {
      if (record.count >= rule.max_impressions_per_visitor) {
        return {
          allowed: false,
          trigger_id: rule.id,
          message: null,
          reason: 'impression_cap_reached',
        };
      }
      if (nowMs - record.lastShownAtMs < rule.cooldown_minutes * 60_000) {
        return {
          allowed: false,
          trigger_id: rule.id,
          message: null,
          reason: 'cooldown_active',
        };
      }
    }

    this.proactiveImpressions.set(key, {
      count: (record?.count ?? 0) + 1,
      lastShownAtMs: nowMs,
    });

    return {
      allowed: true,
      trigger_id: rule.id,
      message: rule.message,
      reason: 'ok',
    };
  }
}
