import { Injectable } from '@nestjs/common';
import type { Namespace } from 'socket.io';
import type { RealtimeEmitterPort } from '../domain/realtime-emitter.port';
import { userRoom } from '../domain/rooms.util';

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

  async revokeUserSockets(userId: string, reason: string): Promise<void> {
    if (!this.agentNamespace) {
      return;
    }
    const room = userRoom(userId);
    const sockets = await this.agentNamespace.in(room).fetchSockets();
    this.agentNamespace.to(room).emit('session.revoked', { reason });
    for (const sock of sockets) {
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
