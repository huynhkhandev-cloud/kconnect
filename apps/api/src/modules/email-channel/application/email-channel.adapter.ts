import { createHash } from 'node:crypto';
import { decryptSecret, encryptSecret } from '../../../common/security/encryption.util';
import { WorkspaceJobRunner } from '../../../common/jobs/workspace-job-runner.service';
import {
  INBOUND_EMAIL_QUEUE,
  type InboundEmailQueue,
} from '../domain/inbound-email-queue.repository';
import { TenantContext } from '../../../common/tenancy/tenant-context.util';
import {
  TENANT_LOOKUP_PORT,
  type TenantLookupPort,
} from '../../../common/tenancy/tenant-lookup.port';
import {
  PLATFORM_POLICY,
  type PlatformPolicyPort,
} from '../../../common/config/platform-policy.port';
import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import {
  emailChannelConfigSchema,
  inboundEmailWebhookRequestSchema,
  type EmailChannelConfig,
  type InboundEmailWebhookRequest,
  type InboundEmailWebhookResponse,
} from '@kconnect/shared';
import {
  ENTITLEMENT_SERVICE,
  type EntitlementServicePort,
} from '../../../common/billing/entitlement.port';
import type {
  ChannelAdapter,
  ChannelConnectivityResult,
  ChannelOutboundMessage,
} from '../../../common/channels/channel-adapter.port';
import { AppConfigService } from '../../../common/config/app-config.service';
import { AppError } from '../../../common/errors/app-error.util';
import {
  DOMAIN_EVENTS,
  type MessageCreatedEvent,
} from '../../../common/events/domain-events.constants';
import { MAIL_PORT, type MailPort } from '../../../common/mail/mail.port';
import { ChannelsService, type ChannelEntity } from '../../channels';
import { CONTACT_REPOSITORY, type ContactRepository } from '../../contacts';
import {
  MessagesService,
  TICKET_MESSAGE_REPOSITORY,
  TICKET_REPOSITORY,
  type TicketEntity,
  type TicketMessageRepository,
  type TicketRepository,
} from '../../tickets';
import {
  buildOutboundEmailMessageId,
  detectAutoReplyOrBounce,
  extractTicketCodeFromSubject,
  htmlToPlainText,
  normalizeEmailMessageId,
  sanitizeEmailHtml,
  stripQuotedEmailReply,
  verifyEmailWebhookSignature,
} from '../domain/email-parser.util';

@Injectable()
export class EmailChannelAdapter implements ChannelAdapter<
  InboundEmailWebhookRequest,
  InboundEmailWebhookResponse
> {
  readonly channelType = 'email' as const;
  private readonly logger = new Logger(EmailChannelAdapter.name);

  constructor(
    @Inject(TENANT_LOOKUP_PORT) private readonly tenants: TenantLookupPort,
    private readonly jobs: WorkspaceJobRunner,
    @Inject(INBOUND_EMAIL_QUEUE) private readonly queue: InboundEmailQueue,
    private readonly config: AppConfigService,
    private readonly channelsService: ChannelsService,
    @Inject(CONTACT_REPOSITORY)
    private readonly contactRepo: ContactRepository,
    @Inject(TICKET_REPOSITORY)
    private readonly ticketRepo: TicketRepository,
    @Inject(TICKET_MESSAGE_REPOSITORY)
    private readonly messageRepo: TicketMessageRepository,
    private readonly messagesService: MessagesService,
    @Inject(MAIL_PORT)
    private readonly mailPort: MailPort,
    @Optional()
    @Inject(ENTITLEMENT_SERVICE)
    private readonly entitlements?: EntitlementServicePort,
    @Optional() @Inject(PLATFORM_POLICY) private readonly platformPolicy?: PlatformPolicyPort,
  ) {}

  private async enabled(): Promise<boolean> {
    const policy = await this.platformPolicy?.policy();
    return policy?.feature_email_channel ?? this.config.get('FEATURE_EMAIL_CHANNEL');
  }

  private async assertEmailChannelEnabled(): Promise<void> {
    if (!(await this.enabled())) {
      throw new AppError('service_unavailable', 'Email channel feature is currently disabled');
    }
  }

  private parseEmailConfig(channel: ChannelEntity): EmailChannelConfig {
    if (channel.type !== 'email') {
      throw new AppError('validation_failed', 'Channel is not an email channel');
    }
    const raw = this.channelsService.decryptChannelConfig(channel);
    const parsed = emailChannelConfigSchema.safeParse(raw);
    if (!parsed.success) {
      throw new AppError('business_rule_violated', 'Email channel configuration is incomplete');
    }
    return parsed.data;
  }

  async receiveInbound(
    channelPublicToken: string,
    payload: InboundEmailWebhookRequest,
    headers: Record<string, string | undefined>,
    rawBodyForSignature?: string,
  ): Promise<InboundEmailWebhookResponse> {
    await this.assertEmailChannelEnabled();

    const channel = await this.channelsService.findActiveByPublicToken(channelPublicToken);
    if (!channel || channel.type !== 'email') {
      throw new AppError('channel_not_found', 'Email channel not found or inactive');
    }

    const emailCfg = this.parseEmailConfig(channel);
    const sigHeader =
      headers['x-kconnect-email-signature'] ?? headers['X-KConnect-Email-Signature'];
    const signingBody = rawBodyForSignature ?? JSON.stringify(payload);
    if (!verifyEmailWebhookSignature(emailCfg.webhook_secret, signingBody, sigHeader)) {
      throw new AppError('identity_verification_failed', 'Invalid inbound email webhook signature');
    }

    const workspaceId = channel.workspaceId;
    if (!workspaceId) {
      if (this.config.get('FEATURE_MULTI_TENANT'))
        throw new AppError('channel_not_found', 'Email channel not found or inactive');
      return this.processInbound(channel, payload);
    }
    return TenantContext.run({ workspaceId, source: 'event' }, () =>
      this.deliverOrPark(channel, payload),
    );
  }

  private async deliverOrPark(
    channel: ChannelEntity,
    payload: InboundEmailWebhookRequest,
  ): Promise<InboundEmailWebhookResponse> {
    const messageId = normalizeEmailMessageId(payload.message_id) ?? payload.message_id;
    const key = createHash('sha256').update(messageId).digest('hex');
    const [response] = await this.jobs.run(
      'email_inbound:' + key,
      60000,
      async (): Promise<InboundEmailWebhookResponse> => {
        const workspaceId = TenantContext.requireWorkspaceId();
        const status = await this.tenants.findWorkspaceStatus(workspaceId);
        if (!status || status === 'deleted')
          throw new AppError('channel_not_found', 'Email channel not found or inactive');
        if (status !== 'suspended') {
          try {
            const result = await TenantContext.run(
              { ...TenantContext.require(), workspaceStatus: status },
              () => this.processInbound(channel, payload),
            );
            await this.queue.remove(key);
            return result;
          } catch (err) {
            if (!(err instanceof AppError) || err.code !== 'quota_exceeded') throw err;
          }
        }
        await this.queue.park(
          {
            channelId: channel.id,
            key,
            ciphertext: encryptSecret(
              JSON.stringify(payload),
              this.config.get('APP_ENCRYPTION_KEY'),
            ),
          },
          new Date(),
        );
        return { status: 'queued', ticket_id: null, ticket_code: null, message_id: null };
      },
    );
    if (!response)
      throw new AppError('service_unavailable', 'Inbound delivery already in progress');
    return response;
  }

  async retryPending(now: Date): Promise<number> {
    const tenant = TenantContext.get();
    if (!tenant || tenant.workspaceStatus === 'suspended' || !(await this.enabled())) return 0;
    let processed = 0;
    for (const item of await this.queue.pending(now)) {
      try {
        const channel = await this.channelsService.getChannelById(item.channelId);
        if (
          !channel.isActive ||
          channel.type !== 'email' ||
          channel.workspaceId !== tenant.workspaceId
        )
          continue;
        const raw = decryptSecret(item.ciphertext, this.config.get('APP_ENCRYPTION_KEY'));
        const payload = inboundEmailWebhookRequestSchema.parse(JSON.parse(raw));
        const result = await this.deliverOrPark(channel, payload);
        if (result.status === 'queued') break;
        processed++;
      } catch {
        this.logger.warn({ channelId: item.channelId }, 'Parked email remains pending');
      }
    }
    return processed;
  }

  private async processInbound(
    channel: ChannelEntity,
    payload: InboundEmailWebhookRequest,
  ): Promise<InboundEmailWebhookResponse> {
    const externalMessageId = normalizeEmailMessageId(payload.message_id);
    if (externalMessageId) {
      const existingMsg = await this.messageRepo.findByExternalId(externalMessageId);
      if (existingMsg) {
        const existingTicket = await this.ticketRepo.findById(existingMsg.ticketId);
        return {
          status: 'duplicate',
          ticket_id: existingMsg.ticketId,
          ticket_code: existingTicket?.code ?? null,
          message_id: existingMsg.id,
        };
      }
    }

    const loopKind = detectAutoReplyOrBounce({
      fromEmail: payload.from_email,
      subject: payload.subject,
      headers: payload.headers,
      isBounce: payload.is_bounce,
    });

    if (loopKind === 'auto_reply') {
      return {
        status: 'ignored_auto_reply',
        ticket_id: null,
        ticket_code: null,
        message_id: null,
      };
    }

    const matchedTicket = await this.resolveThreadedTicket(channel.id, payload);

    if (loopKind === 'bounce') {
      if (matchedTicket) {
        const bounceNote = `Email delivery bounce received from ${payload.from_email}: ${payload.bounce_reason ?? payload.subject}`;
        const noteRes = await this.messagesService.sendMessageAsAutomation({
          ruleId: channel.id,
          ticketId: matchedTicket.id,
          type: 'note',
          content: bounceNote,
          depth: 0,
          chainId: `bounce:${matchedTicket.id}`,
        });
        return {
          status: 'bounce_recorded',
          ticket_id: matchedTicket.id,
          ticket_code: matchedTicket.code,
          message_id: noteRes.message.id,
        };
      }
      return {
        status: 'bounce_recorded',
        ticket_id: null,
        ticket_code: null,
        message_id: null,
      };
    }

    const contact = await this.resolveEmailContact(payload.from_email, payload.from_name);
    if (contact.isBlocked) {
      return {
        status: 'ignored_blocked',
        ticket_id: null,
        ticket_code: null,
        message_id: null,
      };
    }

    const sanitizedHtml = payload.html ? sanitizeEmailHtml(payload.html) : null;
    const rawPlain =
      payload.text && payload.text.trim().length > 0
        ? payload.text
        : sanitizedHtml
          ? htmlToPlainText(sanitizedHtml)
          : payload.subject;
    const content = stripQuotedEmailReply(rawPlain).slice(0, 10_000) || '(Empty email body)';

    const isReplyToExisting = Boolean(matchedTicket && matchedTicket.status !== 'closed');
    const result = await this.messagesService.sendMessageAsContact({
      contactId: contact.id,
      channelId: channel.id,
      ticketId: matchedTicket?.id ?? null,
      subject: payload.subject.trim() || '(No subject)',
      content,
      contentHtml: sanitizedHtml,
      externalId: externalMessageId,
      metadata: {
        email_from: payload.from_email.toLowerCase(),
        email_to: payload.to_email.toLowerCase(),
        email_subject: payload.subject,
        in_reply_to: payload.in_reply_to ?? null,
      },
    });

    return {
      status: isReplyToExisting ? 'reply_appended' : 'ticket_created',
      ticket_id: result.ticket.id,
      ticket_code: result.ticket.code,
      message_id: result.message.id,
    };
  }

  async sendOutbound(
    channelId: string,
    message: ChannelOutboundMessage,
  ): Promise<{ externalId?: string }> {
    if (!(await this.enabled())) {
      return {};
    }
    if (!message.recipientEmail) {
      return {};
    }

    const channel = await this.channelsService.getChannelById(channelId);
    if (!channel.isActive || channel.type !== 'email') {
      return {};
    }
    const emailCfg = this.parseEmailConfig(channel);

    const outboundMessageId = buildOutboundEmailMessageId(
      message.ticketCode,
      message.messageId,
      emailCfg.outbound_from,
    );
    const cleanSubject = message.ticketSubject.replace(/^re:\s*/i, '').trim();
    const subject = cleanSubject.includes(`[${message.ticketCode}]`)
      ? `Re: ${cleanSubject}`
      : `Re: [${message.ticketCode}] ${cleanSubject}`;

    const headers: Record<string, string> = {
      'Message-ID': outboundMessageId,
    };
    if (message.inReplyTo) {
      headers['In-Reply-To'] = message.inReplyTo;
    }
    if (message.references && message.references.length > 0) {
      headers['References'] = message.references.join(' ');
    }

    if (this.entitlements) {
      try {
        await this.entitlements.consume('email_sends', 1, {
          idempotencyKey: `email_out:${message.messageId}`,
          refType: 'ticket_message',
          refId: message.messageId,
        });
      } catch (err) {
        if (err instanceof AppError && err.code === 'quota_exceeded') {
          this.logger.warn(
            { ticketId: message.ticketId, messageId: message.messageId },
            'Outbound email skipped_quota (email_sends bucket exhausted)',
          );
          return { externalId: 'skipped_quota' };
        }
        throw err;
      }
    }

    await this.mailPort.send({
      from: emailCfg.outbound_from,
      replyTo: emailCfg.inbound_address,
      to: message.recipientEmail,
      subject,
      text: message.content,
      html: message.contentHtml ?? undefined,
      headers,
    });

    await this.messageRepo.setExternalId(message.messageId, outboundMessageId);
    return { externalId: outboundMessageId };
  }

  async testConnectivity(channelId: string): Promise<ChannelConnectivityResult> {
    if (!(await this.enabled())) {
      return {
        ok: false,
        channelType: 'email',
        details: { feature_enabled: false },
        error: 'FEATURE_EMAIL_CHANNEL is disabled',
      };
    }

    const channel = await this.channelsService.getChannelById(channelId);
    if (channel.type !== 'email') {
      return {
        ok: false,
        channelType: channel.type,
        details: {},
        error: 'Channel is not configured with type "email"',
      };
    }

    try {
      const cfg = this.parseEmailConfig(channel);
      return {
        ok: true,
        channelType: 'email',
        details: {
          inbound_address: cfg.inbound_address,
          outbound_from: cfg.outbound_from,
          outbound_name: cfg.outbound_name,
          webhook_configured: Boolean(cfg.webhook_secret),
          feature_enabled: true,
        },
      };
    } catch (err) {
      return {
        ok: false,
        channelType: 'email',
        details: { feature_enabled: true },
        error: err instanceof Error ? err.message : 'Invalid email channel configuration',
      };
    }
  }

  @OnEvent(DOMAIN_EVENTS.MESSAGE_CREATED)
  async handleOutboundAgentReply(event: MessageCreatedEvent): Promise<void> {
    if (!(await this.enabled())) {
      return;
    }
    if (event.isInternal || (event.senderType !== 'agent' && event.senderType !== 'bot')) {
      return;
    }

    try {
      const ticket = await this.ticketRepo.findById(event.ticketId);
      if (!ticket || ticket.channelType !== 'email') {
        return;
      }

      const contact = await this.contactRepo.findById(ticket.contactId);
      if (!contact?.email) {
        return;
      }

      const priorExternalIds = await this.messageRepo.findExternalIdsForTicket(ticket.id, 20);
      const latestExternalId = priorExternalIds[priorExternalIds.length - 1] ?? null;

      await this.sendOutbound(ticket.channelId, {
        ticketId: ticket.id,
        ticketCode: ticket.code,
        ticketSubject: ticket.subject,
        messageId: event.messageId,
        content: event.content,
        recipientEmail: contact.email,
        recipientExternalId: contact.externalId,
        inReplyTo: latestExternalId,
        references: priorExternalIds,
      });
    } catch (err) {
      this.logger.error(
        { err, ticketId: event.ticketId, messageId: event.messageId },
        'Failed to deliver outbound email reply',
      );
    }
  }

  private async resolveThreadedTicket(
    channelId: string,
    payload: InboundEmailWebhookRequest,
  ): Promise<TicketEntity | null> {
    // 1. In-Reply-To header
    const inReplyTo = normalizeEmailMessageId(payload.in_reply_to);
    if (inReplyTo) {
      const msg = await this.messageRepo.findByExternalId(inReplyTo);
      if (msg) {
        const ticket = await this.ticketRepo.findById(msg.ticketId);
        if (ticket && ticket.channelId === channelId) {
          return ticket;
        }
      }
    }

    // 2. References header (newest first)
    for (let i = payload.references.length - 1; i >= 0; i -= 1) {
      const ref = normalizeEmailMessageId(payload.references[i]);
      if (!ref) continue;
      const msg = await this.messageRepo.findByExternalId(ref);
      if (msg) {
        const ticket = await this.ticketRepo.findById(msg.ticketId);
        if (ticket && ticket.channelId === channelId) {
          return ticket;
        }
      }
    }

    // 3. Ticket code in Subject ([KC-000123])
    const code = extractTicketCodeFromSubject(payload.subject);
    if (code) {
      const ticket = await this.ticketRepo.findByCode(code);
      if (ticket && ticket.channelId === channelId) {
        return ticket;
      }
    }

    return null;
  }

  private async resolveEmailContact(email: string, name?: string | null) {
    const normalized = email.trim().toLowerCase();
    const existing = await this.contactRepo.findByEmail(normalized);
    if (existing) {
      return existing;
    }
    return this.contactRepo.create({
      email: normalized,
      name: name?.trim() || normalized.split('@')[0] || 'Email Customer',
      isIdentityVerified: false,
      visitorIds: [],
    });
  }
}
