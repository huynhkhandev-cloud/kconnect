import { ResolvedTenantInterceptor } from '../../../common/tenancy/resolved-tenant.interceptor';
import { TenantContext, type TenantContextData } from '../../../common/tenancy/tenant-context.util';
import { WorkspacesService } from '../../workspaces';
import { Inject, Injectable, OnModuleDestroy, UseInterceptors } from '@nestjs/common';
import {
  ConnectedSocket,
  MessageBody,
  OnGatewayConnection,
  OnGatewayDisconnect,
  OnGatewayInit,
  SubscribeMessage,
  WebSocketGateway,
} from '@nestjs/websockets';
import {
  widgetIdentifyPayloadSchema,
  widgetMessageReadPayloadSchema,
  widgetMessageSendPayloadSchema,
  widgetPageViewedPayloadSchema,
  type RealtimeAck,
} from '@kconnect/shared';
import type { Namespace, Socket } from 'socket.io';
import { verifyWidgetSessionToken } from '../../../common/auth/widget-session-token.util';
import { AppConfigService } from '../../../common/config/app-config.service';
import { AppError } from '../../../common/errors/app-error.util';
import { ChannelsService, resolvePreChatTopicCategoryId } from '../../channels';
import { ContactsService, presentContact } from '../../contacts';
import {
  MessagesService,
  TICKET_REPOSITORY,
  presentTicketMessage,
  type TicketRepository,
} from '../../tickets';
import { contactRoom, ticketRoom } from '../domain/rooms.util';
import { SocketRateLimiter } from '../domain/socket-rate-limiter.util';
import { SocketRealtimeEmitter } from './socket-realtime.emitter';

interface WidgetSocketData {
  tenant?: TenantContextData;
  expiresAt: number;
  contactId: string;
  channelId: string;
  visitorId: string;
}

const MESSAGE_LIMIT_MAX = 30;
const MESSAGE_LIMIT_WINDOW_MS = 10_000;
const TYPING_LIMIT_MAX = 10;
const TYPING_LIMIT_WINDOW_MS = 10_000;
const PAGE_VIEW_LIMIT_MAX = 1;
const PAGE_VIEW_LIMIT_WINDOW_MS = 5_000;
const TYPING_AUTO_EXPIRE_MS = 6_000;
const MAX_PAYLOAD_BYTES = 100 * 1024;

function extractWidgetSessionToken(socket: Socket): string | null {
  const authToken = (socket.handshake.auth as { session_token?: unknown } | undefined)
    ?.session_token;
  if (typeof authToken === 'string' && authToken.trim().length > 0) {
    return authToken.trim();
  }
  const headerToken = socket.handshake.headers['x-widget-session'];
  if (typeof headerToken === 'string' && headerToken.trim().length > 0) {
    return headerToken.trim();
  }
  return null;
}

function toAckError(err: unknown): RealtimeAck<never> {
  if (err instanceof AppError) {
    return { ok: false, error: { code: err.code, message: err.message } };
  }
  return { ok: false, error: { code: 'internal_error', message: 'Command failed' } };
}

@Injectable()
@UseInterceptors(ResolvedTenantInterceptor)
@WebSocketGateway({
  namespace: '/widget',
  allowEIO3: false,
  maxHttpBufferSize: MAX_PAYLOAD_BYTES,
  pingInterval: 25_000,
  pingTimeout: 20_000,
  cors: {
    origin: true,
    credentials: true,
  },
})
export class WidgetGateway
  implements OnGatewayInit, OnGatewayConnection, OnGatewayDisconnect, OnModuleDestroy
{
  private readonly rateLimiter = new SocketRateLimiter();
  private readonly typingTimers = new Map<string, ReturnType<typeof setTimeout>>();

  constructor(
    private readonly config: AppConfigService,
    private readonly workspaces: WorkspacesService,
    private readonly channelsService: ChannelsService,
    private readonly contactsService: ContactsService,
    private readonly messagesService: MessagesService,
    @Inject(TICKET_REPOSITORY)
    private readonly ticketRepo: TicketRepository,
    private readonly realtimeEmitter: SocketRealtimeEmitter,
  ) {}

  onModuleDestroy(): void {
    for (const timer of this.typingTimers.values()) {
      clearTimeout(timer);
    }
    this.typingTimers.clear();
  }

  afterInit(namespace: Namespace): void {
    this.realtimeEmitter.registerWidgetNamespace(namespace);

    namespace.use((socket, next) => {
      void this.authenticateHandshake(socket)
        .then(() => next())
        .catch((err: unknown) => {
          const code = err instanceof AppError ? err.code : 'unauthenticated';
          next(new Error(code));
        });
    });
  }

  async handleConnection(socket: Socket): Promise<void> {
    const data = socket.data as Partial<WidgetSocketData>;
    if (!data.contactId) {
      socket.disconnect(true);
      return;
    }
    await socket.join(contactRoom(data.contactId, data.tenant?.workspaceId));
    const expiry = setTimeout(
      () => socket.disconnect(false),
      Math.max(0, (data.expiresAt ?? 0) - Date.now()),
    );
    expiry.unref();
    socket.once('disconnect', () => clearTimeout(expiry));
  }

  handleDisconnect(socket: Socket): void {
    this.rateLimiter.clearSocket(socket.id);
  }

  @SubscribeMessage('message.send')
  async handleMessageSend(
    @ConnectedSocket() socket: Socket,
    @MessageBody() rawBody: unknown,
  ): Promise<
    RealtimeAck<{
      message: ReturnType<typeof presentTicketMessage>;
      ticket: { id: string; code: string; status: string };
    }>
  > {
    try {
      const session = await this.requireSession(socket);
      if (
        !this.rateLimiter.consume(
          `${socket.id}:message`,
          MESSAGE_LIMIT_MAX,
          MESSAGE_LIMIT_WINDOW_MS,
        )
      ) {
        socket.emit('error', { code: 'rate_limited', message: 'Message rate limit exceeded' });
        return {
          ok: false,
          error: { code: 'rate_limited', message: 'Message rate limit exceeded' },
        };
      }

      const parsed = widgetMessageSendPayloadSchema.safeParse(rawBody);
      if (!parsed.success) {
        throw new AppError('validation_failed', 'Invalid message.send payload');
      }

      let categoryId: string | null = null;
      if (parsed.data.topic || parsed.data.category_id) {
        const channel = await this.channelsService.getChannelById(session.channelId);
        categoryId = resolvePreChatTopicCategoryId(
          channel,
          parsed.data.topic,
          parsed.data.category_id,
        );
      }

      const result = await this.messagesService.sendMessageAsContact({
        contactId: session.contactId,
        channelId: session.channelId,
        content: parsed.data.content,
        attachmentIds: parsed.data.attachment_ids,
        clientMessageId: parsed.data.client_message_id ?? null,
        categoryId,
        customFields: parsed.data.custom_fields,
      });

      return {
        ok: true,
        data: {
          message: presentTicketMessage(result.message),
          ticket: {
            id: result.ticket.id,
            code: result.ticket.code,
            status: result.ticket.status,
          },
        },
      };
    } catch (err) {
      return toAckError(err);
    }
  }

  @SubscribeMessage('typing.start')
  async handleTypingStart(@ConnectedSocket() socket: Socket): Promise<void> {
    try {
      if (
        !this.rateLimiter.consume(`${socket.id}:typing`, TYPING_LIMIT_MAX, TYPING_LIMIT_WINDOW_MS)
      ) {
        socket.emit('error', { code: 'rate_limited', message: 'Typing rate limit exceeded' });
        return;
      }

      const session = await this.requireSession(socket);
      const activeTicket = await this.ticketRepo.findLatestActiveByContactAndChannel(
        session.contactId,
        session.channelId,
      );
      if (!activeTicket || activeTicket.status === 'closed') {
        return;
      }

      const actor = { type: 'contact' as const, id: session.contactId };
      this.realtimeEmitter.emitToAgentRooms([ticketRoom(activeTicket.id)], 'typing.started', {
        ticket_id: activeTicket.id,
        actor,
      });

      const timerKey = `${activeTicket.id}:${session.contactId}`;
      const existing = this.typingTimers.get(timerKey);
      if (existing) {
        clearTimeout(existing);
      }
      const timer = setTimeout(() => {
        this.typingTimers.delete(timerKey);
        this.realtimeEmitter.emitToAgentRooms([ticketRoom(activeTicket.id)], 'typing.stopped', {
          ticket_id: activeTicket.id,
          actor,
        });
      }, TYPING_AUTO_EXPIRE_MS);
      timer.unref?.();
      this.typingTimers.set(timerKey, timer);
    } catch {
      // Ignore
    }
  }

  @SubscribeMessage('typing.stop')
  async handleTypingStop(@ConnectedSocket() socket: Socket): Promise<void> {
    try {
      const session = await this.requireSession(socket);
      const activeTicket = await this.ticketRepo.findLatestActiveByContactAndChannel(
        session.contactId,
        session.channelId,
      );
      if (!activeTicket) {
        return;
      }
      const timerKey = `${activeTicket.id}:${session.contactId}`;
      const existing = this.typingTimers.get(timerKey);
      if (existing) {
        clearTimeout(existing);
        this.typingTimers.delete(timerKey);
      }
      this.realtimeEmitter.emitToAgentRooms([ticketRoom(activeTicket.id)], 'typing.stopped', {
        ticket_id: activeTicket.id,
        actor: { type: 'contact', id: session.contactId },
      });
    } catch {
      // Ignore
    }
  }

  @SubscribeMessage('message.read')
  async handleMessageRead(
    @ConnectedSocket() socket: Socket,
    @MessageBody() rawBody: unknown,
  ): Promise<RealtimeAck> {
    try {
      const session = await this.requireSession(socket);
      const parsed = widgetMessageReadPayloadSchema.safeParse(rawBody);
      if (!parsed.success) {
        throw new AppError('validation_failed', 'Invalid message.read payload');
      }

      const activeTicket = await this.ticketRepo.findLatestActiveByContactAndChannel(
        session.contactId,
        session.channelId,
      );
      if (!activeTicket) {
        throw new AppError('ticket_not_found', 'No active ticket found');
      }

      const result = await this.messagesService.markReadByContact(
        session.contactId,
        activeTicket.id,
        parsed.data.up_to_message_id,
      );
      return { ok: true, data: result as unknown as Record<string, unknown> };
    } catch (err) {
      return toAckError(err);
    }
  }

  @SubscribeMessage('page.viewed')
  async handlePageViewed(
    @ConnectedSocket() socket: Socket,
    @MessageBody() rawBody: unknown,
  ): Promise<void> {
    try {
      const session = await this.requireSession(socket);
      if (
        !this.rateLimiter.consume(
          `${socket.id}:page_viewed`,
          PAGE_VIEW_LIMIT_MAX,
          PAGE_VIEW_LIMIT_WINDOW_MS,
        )
      ) {
        return;
      }

      const parsed = widgetPageViewedPayloadSchema.safeParse(rawBody);
      if (!parsed.success) {
        return;
      }

      await this.contactsService.updateContextForContact(
        session.contactId,
        {
          page_url: parsed.data.url,
          user_agent:
            typeof socket.handshake.headers['user-agent'] === 'string'
              ? socket.handshake.headers['user-agent']
              : undefined,
        },
        socket.handshake.address,
      );
    } catch {
      // Non-critical telemetry update
    }
  }

  @SubscribeMessage('identify')
  async handleIdentify(
    @ConnectedSocket() socket: Socket,
    @MessageBody() rawBody: unknown,
  ): Promise<RealtimeAck<ReturnType<typeof presentContact>>> {
    try {
      const session = await this.requireSession(socket);
      const parsed = widgetIdentifyPayloadSchema.safeParse(rawBody);
      if (!parsed.success) {
        throw new AppError('validation_failed', 'Invalid identify payload');
      }

      const channel = await this.channelsService.getChannelById(session.channelId);
      const result = await this.contactsService.identifyContact({
        currentContactId: session.contactId,
        visitorId: session.visitorId,
        identity: parsed.data,
        identitySecret: this.channelsService.decryptIdentitySecret(channel),
        isIdentityVerificationRequired: channel.isIdentityVerificationRequired,
      });

      if (result.contact.id !== session.contactId) {
        await socket.leave(contactRoom(session.contactId));
        session.contactId = result.contact.id;
        await socket.join(contactRoom(result.contact.id));
      }

      return { ok: true, data: presentContact(result.contact) };
    } catch (err) {
      return toAckError(err);
    }
  }

  private async authenticateHandshake(socket: Socket): Promise<void> {
    const token = extractWidgetSessionToken(socket);
    if (!token) {
      throw new AppError('unauthenticated', 'Missing widget session token');
    }

    const claims = verifyWidgetSessionToken(token, this.config.get('JWT_ACCESS_SECRET'));
    const supplied: unknown = socket.handshake.auth?.channel_token;
    if (
      supplied !== undefined &&
      (typeof supplied !== 'string' ||
        !supplied.trim() ||
        (claims.channelToken && claims.channelToken !== supplied))
    )
      throw new AppError('unauthenticated', 'Channel token mismatch');
    const { channel, tenant } = await this.workspaces.resolveWidgetChannel(
      claims.channelToken ?? supplied,
      claims.channelId,
    );
    if (tenant)
      await TenantContext.run(tenant, () => this.contactsService.getContactById(claims.contactId));

    const origin =
      typeof socket.handshake.headers.origin === 'string'
        ? socket.handshake.headers.origin
        : undefined;
    if (!this.channelsService.isOriginAllowed(channel, origin)) {
      throw new AppError('origin_not_allowed', 'Origin is not allowed for this channel');
    }

    const data: WidgetSocketData = {
      tenant: tenant ?? undefined,
      expiresAt: claims.exp * 1000,
      contactId: claims.contactId,
      channelId: claims.channelId,
      visitorId: claims.visitorId,
    };
    socket.data = data;
  }

  private async requireSession(socket: Socket): Promise<WidgetSocketData> {
    const data = socket.data as Partial<WidgetSocketData>;
    if (
      !data.contactId ||
      !data.channelId ||
      !data.visitorId ||
      !data.expiresAt ||
      data.expiresAt <= Date.now()
    ) {
      throw new AppError('unauthenticated', 'Widget socket is not authenticated');
    }
    if (data.tenant) {
      const current = await this.workspaces.resolveWidgetWorkspace(data.channelId);
      if (current?.workspaceId !== data.tenant.workspaceId)
        throw new AppError('unauthenticated', 'Channel changed');
    }
    return data as WidgetSocketData;
  }
}
