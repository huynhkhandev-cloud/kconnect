import { Inject, Injectable, OnModuleDestroy } from '@nestjs/common';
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
  agentMessageSendPayloadSchema,
  agentPresenceSetPayloadSchema,
  agentTicketJoinPayloadSchema,
  agentTicketLeavePayloadSchema,
  agentTicketReadPayloadSchema,
  agentTypingPayloadSchema,
  type RealtimeAck,
} from '@kconnect/shared';
import type { Namespace, Socket } from 'socket.io';
import type { AuthenticatedUser } from '../../../common/auth/auth-user.types';
import { verifyAccessToken } from '../../../common/auth/jwt-token.util';
import { getPermissionsForRole } from '../../../common/auth/permission-matrix.constants';
import {
  TEAM_MEMBERSHIP_LOOKUP,
  type TeamMembershipLookupPort,
} from '../../../common/auth/team-membership-lookup.port';
import { AppConfigService } from '../../../common/config/app-config.service';
import { AppError } from '../../../common/errors/app-error.util';
import {
  TENANT_LOOKUP_PORT,
  type TenantLookupPort,
} from '../../../common/tenancy/tenant-lookup.port';
import { MessagesService, TicketsService, presentTicketMessage } from '../../tickets';
import { USER_REPOSITORY, UsersService, type UserRepository } from '../../users';
import { PresenceService } from '../application/presence.service';
import {
  BOARD_ROOM,
  billingRoom,
  contactRoom,
  entitlementRoom,
  teamRoom,
  ticketRoom,
  userRoom,
} from '../domain/rooms.util';
import { SocketRateLimiter } from '../domain/socket-rate-limiter.util';
import { SocketRealtimeEmitter } from './socket-realtime.emitter';

interface AgentSocketData {
  userId: string;
  sid: string;
  fullName: string;
  avatarUrl: string | null;
  initialRooms: string[];
}

const MESSAGE_LIMIT_MAX = 30;
const MESSAGE_LIMIT_WINDOW_MS = 10_000;
const TYPING_LIMIT_MAX = 10;
const TYPING_LIMIT_WINDOW_MS = 10_000;
const TYPING_AUTO_EXPIRE_MS = 6_000;
const MAX_PAYLOAD_BYTES = 100 * 1024;

function extractHandshakeToken(socket: Socket): string | null {
  const authToken = (socket.handshake.auth as { token?: unknown } | undefined)?.token;
  if (typeof authToken === 'string' && authToken.trim().length > 0) {
    return authToken.trim();
  }
  const authHeader = socket.handshake.headers.authorization;
  if (typeof authHeader === 'string' && authHeader.toLowerCase().startsWith('bearer ')) {
    return authHeader.slice(7).trim();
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
@WebSocketGateway({
  namespace: '/agent',
  allowEIO3: false,
  maxHttpBufferSize: MAX_PAYLOAD_BYTES,
  pingInterval: 25_000,
  pingTimeout: 20_000,
  cors: {
    origin: true,
    credentials: true,
  },
})
export class AgentGateway
  implements OnGatewayInit, OnGatewayConnection, OnGatewayDisconnect, OnModuleDestroy
{
  private readonly rateLimiter = new SocketRateLimiter();
  private readonly typingTimers = new Map<string, ReturnType<typeof setTimeout>>();

  constructor(
    private readonly config: AppConfigService,
    @Inject(USER_REPOSITORY)
    private readonly userRepo: UserRepository,
    @Inject(TEAM_MEMBERSHIP_LOOKUP)
    private readonly teamLookup: TeamMembershipLookupPort,
    private readonly ticketsService: TicketsService,
    private readonly messagesService: MessagesService,
    private readonly usersService: UsersService,
    private readonly presenceService: PresenceService,
    private readonly realtimeEmitter: SocketRealtimeEmitter,
    @Inject(TENANT_LOOKUP_PORT)
    private readonly tenantLookup: TenantLookupPort,
  ) {}

  onModuleDestroy(): void {
    for (const timer of this.typingTimers.values()) {
      clearTimeout(timer);
    }
    this.typingTimers.clear();
  }

  afterInit(namespace: Namespace): void {
    this.realtimeEmitter.registerAgentNamespace(namespace);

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
    const data = socket.data as Partial<AgentSocketData>;
    if (!data.userId) {
      socket.disconnect(true);
      return;
    }

    // Join pre-resolved rooms immediately before any async presence DB update
    if (data.initialRooms && data.initialRooms.length > 0) {
      await socket.join(data.initialRooms);
    }
    await this.presenceService.onAgentConnect(data.userId, socket.id);
  }

  handleDisconnect(socket: Socket): void {
    this.rateLimiter.clearSocket(socket.id);
    const data = socket.data as Partial<AgentSocketData>;
    if (data.userId) {
      this.presenceService.onAgentDisconnect(data.userId, socket.id);
    }
  }

  @SubscribeMessage('ticket.join')
  async handleTicketJoin(
    @ConnectedSocket() socket: Socket,
    @MessageBody() rawBody: unknown,
  ): Promise<RealtimeAck<{ last_message_id: string | null }>> {
    try {
      const actor = await this.resolveFreshActor(socket);
      const parsed = agentTicketJoinPayloadSchema.safeParse(rawBody);
      if (!parsed.success) {
        throw new AppError('validation_failed', 'Invalid ticket.join payload');
      }

      const ticket = await this.ticketsService.getVisibleTicketEntity(actor, parsed.data.ticket_id);
      await socket.join(ticketRoom(ticket.id));

      const messages = await this.messagesService.listMessagesForAgent(actor, ticket.id, {
        limit: 50,
        include_internal: true,
      });
      const lastMsg = messages.items[messages.items.length - 1];

      return {
        ok: true,
        data: { last_message_id: lastMsg ? lastMsg.id : null },
      };
    } catch (err) {
      return toAckError(err);
    }
  }

  @SubscribeMessage('ticket.leave')
  async handleTicketLeave(
    @ConnectedSocket() socket: Socket,
    @MessageBody() rawBody: unknown,
  ): Promise<RealtimeAck> {
    try {
      const parsed = agentTicketLeavePayloadSchema.safeParse(rawBody);
      if (!parsed.success) {
        throw new AppError('validation_failed', 'Invalid ticket.leave payload');
      }
      await socket.leave(ticketRoom(parsed.data.ticket_id));
      return { ok: true };
    } catch (err) {
      return toAckError(err);
    }
  }

  @SubscribeMessage('message.send')
  async handleMessageSend(
    @ConnectedSocket() socket: Socket,
    @MessageBody() rawBody: unknown,
  ): Promise<RealtimeAck<ReturnType<typeof presentTicketMessage>>> {
    try {
      const actor = await this.resolveFreshActor(socket);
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

      const parsed = agentMessageSendPayloadSchema.safeParse(rawBody);
      if (!parsed.success) {
        throw new AppError('validation_failed', 'Invalid message.send payload');
      }

      const result = await this.messagesService.sendMessageAsAgent(actor, parsed.data.ticket_id, {
        type: parsed.data.type,
        content: parsed.data.content,
        attachment_ids: parsed.data.attachment_ids,
        mention_user_ids: parsed.data.mention_user_ids,
        client_message_id: parsed.data.client_message_id,
      });

      return { ok: true, data: presentTicketMessage(result.message) };
    } catch (err) {
      return toAckError(err);
    }
  }

  @SubscribeMessage('typing.start')
  async handleTypingStart(
    @ConnectedSocket() socket: Socket,
    @MessageBody() rawBody: unknown,
  ): Promise<void> {
    try {
      if (
        !this.rateLimiter.consume(`${socket.id}:typing`, TYPING_LIMIT_MAX, TYPING_LIMIT_WINDOW_MS)
      ) {
        socket.emit('error', { code: 'rate_limited', message: 'Typing rate limit exceeded' });
        return;
      }

      const actor = await this.resolveFreshActor(socket);
      const parsed = agentTypingPayloadSchema.safeParse(rawBody);
      if (!parsed.success) {
        return;
      }

      const ticket = await this.ticketsService.getVisibleTicketEntity(actor, parsed.data.ticket_id);
      const data = socket.data as AgentSocketData;

      const typingActor = {
        type: 'agent' as const,
        id: actor.id,
        name: data.fullName,
        avatar_url: data.avatarUrl,
      };

      this.realtimeEmitter.emitToAgentRooms([ticketRoom(ticket.id)], 'typing.started', {
        ticket_id: ticket.id,
        actor: typingActor,
      });

      // Internal note typing NEVER broadcasts to the customer widget (docs/07 §6)
      if (!parsed.data.is_internal) {
        this.realtimeEmitter.emitToWidgetRooms([contactRoom(ticket.contactId)], 'typing.started', {
          ticket_id: ticket.id,
          actor: { type: 'agent', name: data.fullName, avatar_url: data.avatarUrl },
        });
      }

      const timerKey = `${ticket.id}:${actor.id}`;
      const existing = this.typingTimers.get(timerKey);
      if (existing) {
        clearTimeout(existing);
      }
      const timer = setTimeout(() => {
        this.typingTimers.delete(timerKey);
        this.realtimeEmitter.emitToAgentRooms([ticketRoom(ticket.id)], 'typing.stopped', {
          ticket_id: ticket.id,
          actor: typingActor,
        });
        if (!parsed.data.is_internal) {
          this.realtimeEmitter.emitToWidgetRooms(
            [contactRoom(ticket.contactId)],
            'typing.stopped',
            {
              ticket_id: ticket.id,
              actor: { type: 'agent', name: data.fullName, avatar_url: data.avatarUrl },
            },
          );
        }
      }, TYPING_AUTO_EXPIRE_MS);
      timer.unref?.();
      this.typingTimers.set(timerKey, timer);
    } catch {
      // Ignore unauthorized or invalid typing frames silently
    }
  }

  @SubscribeMessage('typing.stop')
  async handleTypingStop(
    @ConnectedSocket() socket: Socket,
    @MessageBody() rawBody: unknown,
  ): Promise<void> {
    try {
      const actor = await this.resolveFreshActor(socket);
      const parsed = agentTypingPayloadSchema.safeParse(rawBody);
      if (!parsed.success) {
        return;
      }
      const ticket = await this.ticketsService.getVisibleTicketEntity(actor, parsed.data.ticket_id);
      const data = socket.data as AgentSocketData;
      const timerKey = `${ticket.id}:${actor.id}`;
      const existing = this.typingTimers.get(timerKey);
      if (existing) {
        clearTimeout(existing);
        this.typingTimers.delete(timerKey);
      }

      this.realtimeEmitter.emitToAgentRooms([ticketRoom(ticket.id)], 'typing.stopped', {
        ticket_id: ticket.id,
        actor: { type: 'agent', id: actor.id, name: data.fullName },
      });

      if (!parsed.data.is_internal) {
        this.realtimeEmitter.emitToWidgetRooms([contactRoom(ticket.contactId)], 'typing.stopped', {
          ticket_id: ticket.id,
          actor: { type: 'agent', name: data.fullName, avatar_url: data.avatarUrl },
        });
      }
    } catch {
      // Ignore unauthorized typing stop
    }
  }

  @SubscribeMessage('ticket.read')
  async handleTicketRead(
    @ConnectedSocket() socket: Socket,
    @MessageBody() rawBody: unknown,
  ): Promise<RealtimeAck> {
    try {
      const actor = await this.resolveFreshActor(socket);
      const parsed = agentTicketReadPayloadSchema.safeParse(rawBody);
      if (!parsed.success) {
        throw new AppError('validation_failed', 'Invalid ticket.read payload');
      }
      const result = await this.messagesService.markReadByAgent(
        actor,
        parsed.data.ticket_id,
        parsed.data.up_to_message_id,
      );
      return { ok: true, data: result as unknown as Record<string, unknown> };
    } catch (err) {
      return toAckError(err);
    }
  }

  @SubscribeMessage('presence.set')
  async handlePresenceSet(
    @ConnectedSocket() socket: Socket,
    @MessageBody() rawBody: unknown,
  ): Promise<RealtimeAck> {
    try {
      const actor = await this.resolveFreshActor(socket);
      const parsed = agentPresenceSetPayloadSchema.safeParse(rawBody);
      if (!parsed.success) {
        throw new AppError('validation_failed', 'Invalid presence.set payload');
      }
      await this.usersService.updateMyAvailability(actor, parsed.data.availability);
      return { ok: true };
    } catch (err) {
      return toAckError(err);
    }
  }

  @SubscribeMessage('presence.heartbeat')
  handlePresenceHeartbeat(@ConnectedSocket() socket: Socket): void {
    const data = socket.data as Partial<AgentSocketData>;
    if (data.userId) {
      this.presenceService.onHeartbeat(data.userId);
    }
  }

  private async authenticateHandshake(socket: Socket): Promise<void> {
    const token = extractHandshakeToken(socket);
    if (!token) {
      throw new AppError('unauthenticated', 'Missing access token');
    }

    const claims = verifyAccessToken(token, this.config.get('JWT_ACCESS_SECRET'));
    if (claims.sm) throw new AppError('forbidden', 'Support sessions cannot join agent presence');
    const user = await this.userRepo.findById(claims.sub);
    if (user && user.sessionVersion !== claims.sv)
      throw new AppError('unauthenticated', 'Session revoked');
    if (!user || user.status !== 'active') {
      throw new AppError('account_disabled', 'Account is disabled or inactive');
    }

    const memberships = await this.teamLookup.findMembershipsByUserId(user.id);
    const initialRooms: string[] = [userRoom(user.id)];
    let role = user.role;
    if (claims.wid) {
      const member = await this.tenantLookup.findActiveMembership(claims.wid, user.id);
      if (!member || member.status !== 'active' || member.workspaceStatus === 'deleted') {
        throw new AppError('forbidden', 'Active workspace membership required');
      }
      role = member.role === 'owner' ? 'admin' : member.role;
      initialRooms.push(entitlementRoom(member.workspaceId));
      if (role === 'admin') {
        initialRooms.push(billingRoom(member.workspaceId));
      }
    }
    for (const m of memberships) {
      initialRooms.push(teamRoom(m.teamId));
    }
    if (role === 'admin' || role === 'manager') {
      initialRooms.push(BOARD_ROOM);
    }

    const data: AgentSocketData = {
      userId: user.id,
      sid: claims.sid,
      fullName: user.fullName,
      avatarUrl: user.avatarUrl,
      initialRooms,
    };
    socket.data = data;
  }

  private async resolveFreshActor(socket: Socket): Promise<AuthenticatedUser> {
    const data = socket.data as Partial<AgentSocketData>;
    if (!data.userId || !data.sid) {
      throw new AppError('unauthenticated', 'Socket is not authenticated');
    }
    const user = await this.userRepo.findById(data.userId);
    if (!user || user.status !== 'active') {
      throw new AppError('account_disabled', 'Account is disabled or inactive');
    }
    const memberships = await this.teamLookup.findMembershipsByUserId(user.id);
    const isTeamLead = memberships.some((m) => m.role === 'lead');
    return {
      id: user.id,
      role: user.role,
      sid: data.sid,
      permissions: getPermissionsForRole(user.role, isTeamLead),
      teamMemberships: memberships,
    };
  }
}
