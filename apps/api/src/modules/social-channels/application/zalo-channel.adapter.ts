import { Inject, Injectable, Logger } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import {
  zaloChannelConfigSchema,
  type SocialInboundTicketItem,
  type SocialInboundWebhookResponse,
  type ZaloChannelConfig,
  type ZaloWebhookEvent,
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
import { ZALO_HTTP_CLIENT, type ZaloHttpClient } from '../domain/social-http.port';
import {
  formatSocialInboundMessage,
  isWithinPlatformReplyWindow,
  verifyZaloWebhookSignature,
} from '../domain/social-webhook.util';

const DEFAULT_ZALO_API_BASE = 'https://openapi.zalo.me';
const ZALO_REPLY_WINDOW_HOURS = 48;
const ZALO_SUPPORTED_EVENTS = new Set([
  'user_send_text',
  'user_send_image',
  'user_send_file',
  'user_send_link',
  'user_send_audio',
  'user_send_video',
  'user_send_sticker',
]);

@Injectable()
export class ZaloChannelAdapter implements ChannelAdapter<
  ZaloWebhookEvent,
  SocialInboundWebhookResponse
> {
  readonly channelType = 'zalo' as const;
  private readonly logger = new Logger(ZaloChannelAdapter.name);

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
    @Inject(ZALO_HTTP_CLIENT)
    private readonly zaloHttp: ZaloHttpClient,
  ) {}

  private assertEnabled(): void {
    if (!this.config.get('FEATURE_SOCIAL_CHANNELS')) {
      throw new AppError('service_unavailable', 'Social channels feature is currently disabled');
    }
  }

  private parseZaloConfig(channel: ChannelEntity): ZaloChannelConfig {
    if (channel.type !== 'zalo') {
      throw new AppError('validation_failed', 'Channel is not a Zalo OA channel');
    }
    const raw = this.channelsService.decryptChannelConfig(channel);
    const parsed = zaloChannelConfigSchema.safeParse(raw);
    if (!parsed.success) {
      throw new AppError('business_rule_violated', 'Zalo OA channel configuration is incomplete');
    }
    return parsed.data;
  }

  async receiveInbound(
    channelPublicToken: string,
    payload: ZaloWebhookEvent,
    headers: Record<string, string | undefined>,
    rawBodyForSignature?: string,
  ): Promise<SocialInboundWebhookResponse> {
    this.assertEnabled();

    const channel = await this.channelsService.findActiveByPublicToken(channelPublicToken);
    if (!channel || channel.type !== 'zalo') {
      throw new AppError('channel_not_found', 'Zalo OA channel not found or inactive');
    }

    const cfg = this.parseZaloConfig(channel);
    const macHeader = headers['x-zevent-signature'] ?? headers['X-ZEvent-Signature'];
    const signingBody = rawBodyForSignature ?? JSON.stringify(payload);

    if (
      !verifyZaloWebhookSignature({
        appId: payload.app_id || cfg.app_id,
        rawBody: signingBody,
        timestamp: payload.timestamp,
        oaSecretKey: cfg.oa_secret_key,
        headerValue: macHeader,
      })
    ) {
      throw new AppError('identity_verification_failed', 'Invalid Zalo OA webhook signature');
    }

    if (!ZALO_SUPPORTED_EVENTS.has(payload.event_name) || !payload.message) {
      return {
        channel_type: 'zalo',
        processed_count: 0,
        items: [
          {
            status: 'ignored_unsupported',
            ticket_id: null,
            ticket_code: null,
            message_id: null,
          },
        ],
      };
    }

    const externalMsgId = `zalo:${payload.message.msg_id}`;
    const existingMsg = await this.messageRepo.findByExternalId(externalMsgId);
    if (existingMsg) {
      const existingTicket = await this.ticketRepo.findById(existingMsg.ticketId);
      return {
        channel_type: 'zalo',
        processed_count: 0,
        items: [
          {
            status: 'duplicate',
            ticket_id: existingMsg.ticketId,
            ticket_code: existingTicket?.code ?? null,
            message_id: existingMsg.id,
          },
        ],
      };
    }

    const externalContactId = `zalo:${payload.sender.id}`;
    let contact = await this.contactRepo.findByExternalId(externalContactId);
    if (!contact) {
      contact = await this.contactRepo.create({
        externalId: externalContactId,
        name: `Zalo User ${payload.sender.id.slice(-6)}`,
        isIdentityVerified: true,
        locale: 'vi',
        customFields: { zalo_user_id: payload.sender.id, zalo_oa_id: cfg.oa_id },
      });
    }

    if (contact.isBlocked) {
      return {
        channel_type: 'zalo',
        processed_count: 0,
        items: [
          { status: 'ignored_blocked', ticket_id: null, ticket_code: null, message_id: null },
        ],
      };
    }

    const activeTicket = await this.ticketRepo.findLatestActiveByContactAndChannel(
      contact.id,
      channel.id,
    );
    const content = formatSocialInboundMessage(
      payload.message.text,
      payload.message.attachments?.map((a) => ({
        type: a.type,
        url: a.payload?.url ?? a.payload?.thumbnail,
        name: a.payload?.name,
      })),
    );

    const res = await this.messagesService.sendMessageAsContact({
      contactId: contact.id,
      channelId: channel.id,
      ticketId: activeTicket?.id ?? null,
      subject: `Zalo: ${content.slice(0, 72)}`,
      content,
      externalId: externalMsgId,
      metadata: {
        zalo_event: payload.event_name,
        zalo_sender_id: payload.sender.id,
      },
    });

    const item: SocialInboundTicketItem = {
      status: activeTicket ? 'reply_appended' : 'ticket_created',
      ticket_id: res.ticket.id,
      ticket_code: res.ticket.code,
      message_id: res.message.id,
    };

    return { channel_type: 'zalo', processed_count: 1, items: [item] };
  }

  async sendOutbound(
    channelId: string,
    message: ChannelOutboundMessage,
  ): Promise<{ externalId?: string }> {
    if (!this.config.get('FEATURE_SOCIAL_CHANNELS')) return {};
    if (!message.recipientExternalId?.startsWith('zalo:')) return {};

    const channel = await this.channelsService.getChannelById(channelId);
    if (!channel.isActive || channel.type !== 'zalo') return {};

    const cfg = this.parseZaloConfig(channel);
    const recipientUserId = message.recipientExternalId.slice('zalo:'.length);
    const sent = await this.zaloHttp.sendCustomerServiceMessage({
      apiBaseUrl: cfg.api_base_url ?? DEFAULT_ZALO_API_BASE,
      accessToken: cfg.access_token,
      recipientUserId,
      text: message.content,
    });

    const externalId = `zalo:${sent.messageId}`;
    await this.messageRepo.setExternalId(message.messageId, externalId);
    return { externalId };
  }

  async testConnectivity(channelId: string): Promise<ChannelConnectivityResult> {
    if (!this.config.get('FEATURE_SOCIAL_CHANNELS')) {
      return {
        ok: false,
        channelType: 'zalo',
        details: { feature_enabled: false },
        error: 'FEATURE_SOCIAL_CHANNELS is disabled',
      };
    }
    const channel = await this.channelsService.getChannelById(channelId);
    if (channel.type !== 'zalo') {
      return {
        ok: false,
        channelType: channel.type,
        details: {},
        error: 'Channel is not configured with type "zalo"',
      };
    }
    try {
      const cfg = this.parseZaloConfig(channel);
      return {
        ok: true,
        channelType: 'zalo',
        details: {
          oa_id: cfg.oa_id,
          app_id: cfg.app_id,
          reply_window_hours: ZALO_REPLY_WINDOW_HOURS,
          webhook_configured: Boolean(cfg.oa_secret_key),
          feature_enabled: true,
        },
      };
    } catch (err) {
      return {
        ok: false,
        channelType: 'zalo',
        details: { feature_enabled: true },
        error: err instanceof Error ? err.message : 'Invalid Zalo OA configuration',
      };
    }
  }

  @OnEvent(DOMAIN_EVENTS.MESSAGE_CREATED)
  async handleOutboundAgentReply(event: MessageCreatedEvent): Promise<void> {
    if (!this.config.get('FEATURE_SOCIAL_CHANNELS')) return;
    if (event.isInternal || (event.senderType !== 'agent' && event.senderType !== 'bot')) return;

    try {
      const ticket = await this.ticketRepo.findById(event.ticketId);
      if (!ticket || ticket.channelType !== 'zalo') return;

      if (!isWithinPlatformReplyWindow(ticket.lastCustomerMessageAt, ZALO_REPLY_WINDOW_HOURS)) {
        this.logger.warn(
          { ticketId: ticket.id, lastCustomerMessageAt: ticket.lastCustomerMessageAt },
          'Zalo OA 48-hour customer-service reply window expired; outbound message skipped',
        );
        return;
      }

      const contact = await this.contactRepo.findById(ticket.contactId);
      if (!contact?.externalId?.startsWith('zalo:')) return;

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
        'Failed to deliver outbound Zalo OA reply',
      );
    }
  }
}
