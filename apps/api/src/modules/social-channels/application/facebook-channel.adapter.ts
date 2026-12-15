import { Inject, Injectable, Logger } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import {
  facebookChannelConfigSchema,
  type FacebookChannelConfig,
  type FacebookWebhookPayload,
  type SocialInboundTicketItem,
  type SocialInboundWebhookResponse,
} from '@kconnect/shared';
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
import { ChannelsService, type ChannelEntity } from '../../channels';
import { CONTACT_REPOSITORY, type ContactRepository } from '../../contacts';
import {
  MessagesService,
  TICKET_MESSAGE_REPOSITORY,
  TICKET_REPOSITORY,
  type TicketMessageRepository,
  type TicketRepository,
} from '../../tickets';
import { FACEBOOK_HTTP_CLIENT, type FacebookHttpClient } from '../domain/social-http.port';
import {
  formatSocialInboundMessage,
  isWithinPlatformReplyWindow,
  verifyConstantTimeToken,
  verifyFacebookWebhookSignature,
} from '../domain/social-webhook.util';

const DEFAULT_FACEBOOK_GRAPH_BASE = 'https://graph.facebook.com';
const FACEBOOK_REPLY_WINDOW_HOURS = 24;

@Injectable()
export class FacebookChannelAdapter implements ChannelAdapter<
  FacebookWebhookPayload,
  SocialInboundWebhookResponse
> {
  readonly channelType = 'facebook' as const;
  private readonly logger = new Logger(FacebookChannelAdapter.name);

  constructor(
    private readonly config: AppConfigService,
    private readonly channelsService: ChannelsService,
    @Inject(CONTACT_REPOSITORY)
    private readonly contactRepo: ContactRepository,
    @Inject(TICKET_REPOSITORY)
    private readonly ticketRepo: TicketRepository,
    @Inject(TICKET_MESSAGE_REPOSITORY)
    private readonly messageRepo: TicketMessageRepository,
    private readonly messagesService: MessagesService,
    @Inject(FACEBOOK_HTTP_CLIENT)
    private readonly facebookHttp: FacebookHttpClient,
  ) {}

  private assertEnabled(): void {
    if (!this.config.get('FEATURE_SOCIAL_CHANNELS')) {
      throw new AppError('service_unavailable', 'Social channels feature is currently disabled');
    }
  }

  private parseFacebookConfig(channel: ChannelEntity): FacebookChannelConfig {
    if (channel.type !== 'facebook') {
      throw new AppError('validation_failed', 'Channel is not a Facebook Messenger channel');
    }
    const raw = this.channelsService.decryptChannelConfig(channel);
    const parsed = facebookChannelConfigSchema.safeParse(raw);
    if (!parsed.success) {
      throw new AppError(
        'business_rule_violated',
        'Facebook Messenger channel configuration is incomplete',
      );
    }
    return parsed.data;
  }

  async verifySubscriptionChallenge(
    channelPublicToken: string,
    mode: string | undefined,
    verifyToken: string | undefined,
    challenge: string | undefined,
  ): Promise<string> {
    this.assertEnabled();
    const channel = await this.channelsService.findActiveByPublicToken(channelPublicToken);
    if (!channel || channel.type !== 'facebook') {
      throw new AppError('channel_not_found', 'Facebook Messenger channel not found or inactive');
    }
    const cfg = this.parseFacebookConfig(channel);
    if (
      mode !== 'subscribe' ||
      !challenge ||
      !verifyConstantTimeToken(cfg.verify_token, verifyToken)
    ) {
      throw new AppError('identity_verification_failed', 'Invalid Facebook webhook verify token');
    }
    return challenge;
  }

  async receiveInbound(
    channelPublicToken: string,
    payload: FacebookWebhookPayload,
    headers: Record<string, string | undefined>,
    rawBodyForSignature?: string,
  ): Promise<SocialInboundWebhookResponse> {
    this.assertEnabled();

    const channel = await this.channelsService.findActiveByPublicToken(channelPublicToken);
    if (!channel || channel.type !== 'facebook') {
      throw new AppError('channel_not_found', 'Facebook Messenger channel not found or inactive');
    }

    const cfg = this.parseFacebookConfig(channel);
    const sigHeader = headers['x-hub-signature-256'] ?? headers['X-Hub-Signature-256'];
    const signingBody = rawBodyForSignature ?? JSON.stringify(payload);
    if (!verifyFacebookWebhookSignature(cfg.app_secret, signingBody, sigHeader)) {
      throw new AppError(
        'identity_verification_failed',
        'Invalid Facebook Messenger X-Hub-Signature-256',
      );
    }

    const items: SocialInboundTicketItem[] = [];
    let processedCount = 0;

    for (const entry of payload.entry) {
      for (const evt of entry.messaging ?? []) {
        if (!evt.message) {
          items.push({
            status: 'ignored_unsupported',
            ticket_id: null,
            ticket_code: null,
            message_id: null,
          });
          continue;
        }

        if (evt.message.is_echo || evt.sender.id === cfg.page_id) {
          items.push({
            status: 'ignored_echo',
            ticket_id: null,
            ticket_code: null,
            message_id: null,
          });
          continue;
        }

        const externalMsgId = `fb:${evt.message.mid}`;
        const existingMsg = await this.messageRepo.findByExternalId(externalMsgId);
        if (existingMsg) {
          const existingTicket = await this.ticketRepo.findById(existingMsg.ticketId);
          items.push({
            status: 'duplicate',
            ticket_id: existingMsg.ticketId,
            ticket_code: existingTicket?.code ?? null,
            message_id: existingMsg.id,
          });
          continue;
        }

        const externalContactId = `fb:${evt.sender.id}`;
        let contact = await this.contactRepo.findByExternalId(externalContactId);
        if (!contact) {
          contact = await this.contactRepo.create({
            externalId: externalContactId,
            name: `Messenger User ${evt.sender.id.slice(-6)}`,
            isIdentityVerified: true,
            customFields: { facebook_psid: evt.sender.id, facebook_page_id: cfg.page_id },
          });
        }

        if (contact.isBlocked) {
          items.push({
            status: 'ignored_blocked',
            ticket_id: null,
            ticket_code: null,
            message_id: null,
          });
          continue;
        }

        const activeTicket = await this.ticketRepo.findLatestActiveByContactAndChannel(
          contact.id,
          channel.id,
        );
        const content = formatSocialInboundMessage(
          evt.message.text,
          evt.message.attachments?.map((a) => ({
            type: a.type,
            url: a.payload?.url,
          })),
        );

        const res = await this.messagesService.sendMessageAsContact({
          contactId: contact.id,
          channelId: channel.id,
          ticketId: activeTicket?.id ?? null,
          subject: `Messenger: ${content.slice(0, 72)}`,
          content,
          externalId: externalMsgId,
          metadata: {
            facebook_psid: evt.sender.id,
            facebook_page_id: entry.id,
          },
        });

        processedCount++;
        items.push({
          status: activeTicket ? 'reply_appended' : 'ticket_created',
          ticket_id: res.ticket.id,
          ticket_code: res.ticket.code,
          message_id: res.message.id,
        });
      }
    }

    return {
      channel_type: 'facebook',
      processed_count: processedCount,
      items,
    };
  }

  async sendOutbound(
    channelId: string,
    message: ChannelOutboundMessage,
  ): Promise<{ externalId?: string }> {
    if (!this.config.get('FEATURE_SOCIAL_CHANNELS')) return {};
    if (!message.recipientExternalId?.startsWith('fb:')) return {};

    const channel = await this.channelsService.getChannelById(channelId);
    if (!channel.isActive || channel.type !== 'facebook') return {};

    const cfg = this.parseFacebookConfig(channel);
    const recipientPsid = message.recipientExternalId.slice('fb:'.length);
    const sent = await this.facebookHttp.sendTextMessage({
      graphApiBaseUrl: cfg.graph_api_base_url ?? DEFAULT_FACEBOOK_GRAPH_BASE,
      pageAccessToken: cfg.page_access_token,
      recipientPsid,
      text: message.content,
    });

    const externalId = `fb:${sent.messageId}`;
    await this.messageRepo.setExternalId(message.messageId, externalId);
    return { externalId };
  }

  async testConnectivity(channelId: string): Promise<ChannelConnectivityResult> {
    if (!this.config.get('FEATURE_SOCIAL_CHANNELS')) {
      return {
        ok: false,
        channelType: 'facebook',
        details: { feature_enabled: false },
        error: 'FEATURE_SOCIAL_CHANNELS is disabled',
      };
    }
    const channel = await this.channelsService.getChannelById(channelId);
    if (channel.type !== 'facebook') {
      return {
        ok: false,
        channelType: channel.type,
        details: {},
        error: 'Channel is not configured with type "facebook"',
      };
    }
    try {
      const cfg = this.parseFacebookConfig(channel);
      return {
        ok: true,
        channelType: 'facebook',
        details: {
          page_id: cfg.page_id,
          reply_window_hours: FACEBOOK_REPLY_WINDOW_HOURS,
          webhook_configured: Boolean(cfg.app_secret && cfg.verify_token),
          feature_enabled: true,
        },
      };
    } catch (err) {
      return {
        ok: false,
        channelType: 'facebook',
        details: { feature_enabled: true },
        error: err instanceof Error ? err.message : 'Invalid Facebook Messenger configuration',
      };
    }
  }

  @OnEvent(DOMAIN_EVENTS.MESSAGE_CREATED)
  async handleOutboundAgentReply(event: MessageCreatedEvent): Promise<void> {
    if (!this.config.get('FEATURE_SOCIAL_CHANNELS')) return;
    if (event.isInternal || (event.senderType !== 'agent' && event.senderType !== 'bot')) return;

    try {
      const ticket = await this.ticketRepo.findById(event.ticketId);
      if (!ticket || ticket.channelType !== 'facebook') return;

      if (!isWithinPlatformReplyWindow(ticket.lastCustomerMessageAt, FACEBOOK_REPLY_WINDOW_HOURS)) {
        this.logger.warn(
          { ticketId: ticket.id, lastCustomerMessageAt: ticket.lastCustomerMessageAt },
          'Facebook Messenger 24-hour standard reply window expired; outbound message skipped',
        );
        return;
      }

      const contact = await this.contactRepo.findById(ticket.contactId);
      if (!contact?.externalId?.startsWith('fb:')) return;

      await this.sendOutbound(ticket.channelId, {
        ticketId: ticket.id,
        ticketCode: ticket.code,
        ticketSubject: ticket.subject,
        messageId: event.messageId,
        content: event.content,
        recipientEmail: contact.email,
        recipientExternalId: contact.externalId,
      });
    } catch (err) {
      this.logger.error(
        { err, ticketId: event.ticketId, messageId: event.messageId },
        'Failed to deliver outbound Facebook Messenger reply',
      );
    }
  }
}
