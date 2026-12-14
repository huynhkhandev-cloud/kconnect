export const REALTIME_EMITTER = Symbol('REALTIME_EMITTER');

export interface RealtimeEmitterPort {
  emitToAgentRooms(rooms: readonly string[], event: string, payload: unknown): void;
  emitToWidgetRooms(rooms: readonly string[], event: string, payload: unknown): void;
  revokeUserSockets(userId: string, reason: string): Promise<void>;
  hasConnectedSocketsForRoom(namespace: 'agent' | 'widget', room: string): Promise<boolean>;
}
