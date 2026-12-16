import { io, type Socket } from 'socket.io-client';
import { getAccessToken } from '../http/auth-token.store';

function resolveSocketBaseUrl(): string {
  const apiBase = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000/api/v1';
  return apiBase.replace(/\/api\/v\d+\/?$/, '').replace(/\/+$/, '');
}

// Support sessions use a separate transport and never start the agent heartbeat.
export function connectSupportSocket(token: string): Socket {
  return io(resolveSocketBaseUrl() + '/agent', {
    auth: { token },
    forceNew: true,
    transports: ['websocket', 'polling'],
  });
}

let agentSocket: Socket | null = null;
let heartbeatTimer: ReturnType<typeof setInterval> | null = null;

export function getAgentSocket(): Socket | null {
  return agentSocket;
}

export function connectAgentSocket(options?: {
  onSessionRevoked?: (reason: string) => void;
}): Socket | null {
  if (typeof window === 'undefined') {
    return null;
  }

  const token = getAccessToken();
  if (!token) {
    return null;
  }

  if (agentSocket && agentSocket.connected) {
    return agentSocket;
  }

  if (agentSocket) {
    agentSocket.auth = { token };
    agentSocket.connect();
    return agentSocket;
  }

  const socket = io(`${resolveSocketBaseUrl()}/agent`, {
    transports: ['websocket', 'polling'],
    auth: { token },
    reconnection: true,
    reconnectionDelay: 1000,
    reconnectionDelayMax: 15_000,
  });

  socket.on('session.revoked', (payload: { reason?: string } | undefined) => {
    disconnectAgentSocket();
    options?.onSessionRevoked?.(payload?.reason ?? 'revoked');
  });

  if (heartbeatTimer) {
    clearInterval(heartbeatTimer);
  }
  heartbeatTimer = setInterval(() => {
    if (socket.connected) {
      socket.emit('presence.heartbeat');
    }
  }, 30_000);

  agentSocket = socket;
  return socket;
}

export function disconnectAgentSocket(): void {
  if (heartbeatTimer) {
    clearInterval(heartbeatTimer);
    heartbeatTimer = null;
  }
  if (agentSocket) {
    agentSocket.removeAllListeners();
    agentSocket.disconnect();
    agentSocket = null;
  }
}
