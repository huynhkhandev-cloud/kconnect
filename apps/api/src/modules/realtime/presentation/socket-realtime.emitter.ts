import { OnEvent } from '@nestjs/event-emitter';
import { DOMAIN_EVENTS } from '../../../common/events/domain-events.constants';
import { supportSessionRoom } from '../domain/rooms.util';
import { Injectable } from '@nestjs/common';
import type { Namespace } from 'socket.io';
import type { RealtimeEmitterPort } from '../domain/realtime-emitter.port';

@Injectable()
export class SocketRealtimeEmitter implements RealtimeEmitterPort {
  private agentNamespace: Namespace | null = null;
  private widgetNamespace: Namespace | null = null;

  registerAgentNamespace(ns: Namespace): void {
    this.agentNamespace = ns;
  }

  registerWidgetNamespace(ns: Namespace): void {
    this.widgetNamespace = ns;
  }

  emitToAgentRooms(rooms: readonly string[], event: string, payload: unknown): void {
    if (!this.agentNamespace || rooms.length === 0) {
      return;
    }
    const uniqueRooms = Array.from(new Set(rooms));
    this.agentNamespace.to(uniqueRooms).emit(event, payload);
  }

  emitToWidgetRooms(rooms: readonly string[], event: string, payload: unknown): void {
    if (!this.widgetNamespace || rooms.length === 0) {
      return;
    }
    const uniqueRooms = Array.from(new Set(rooms));
    this.widgetNamespace.to(uniqueRooms).emit(event, payload);
  }

  @OnEvent(DOMAIN_EVENTS.SUPPORT_SESSION_CHANGED)
  revokeSupportSession({
    workspaceId,
    id,
    version,
  }: {
    workspaceId: string;
    id: string;
    version: number;
  }) {
    this.agentNamespace?.in(supportSessionRoom(workspaceId, id, version)).disconnectSockets(false);
  }

  async revokeUserSockets(userId: string, reason: string): Promise<void> {
    if (!this.agentNamespace) {
      return;
    }
    // Account-wide revocation must also reach other workspaces and support sessions.
    const sockets = await this.agentNamespace.fetchSockets();
    for (const sock of sockets) {
      if ((sock.data as { userId?: string }).userId !== userId) continue;
      sock.emit('session.revoked', { reason });
      sock.disconnect(false);
    }
  }

  async hasConnectedSocketsForRoom(namespace: 'agent' | 'widget', room: string): Promise<boolean> {
    const ns = namespace === 'agent' ? this.agentNamespace : this.widgetNamespace;
    if (!ns) {
      return false;
    }
    const sockets = await ns.in(room).fetchSockets();
    return sockets.length > 0;
  }
}
