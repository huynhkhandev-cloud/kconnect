export type WidgetSocketEventHandler = (payload: unknown) => void;

export interface WidgetSocketCallbacks {
  onConnect?: () => void;
  onReconnect?: () => void;
  onDisconnect?: () => void;
  onAuthError?: (code: string) => void;
  onEvent?: (eventName: string, payload: unknown) => void;
}

interface PendingAck {
  resolve: (value: unknown) => void;
  reject: (err: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

const NAMESPACE = '/widget';
const INITIAL_BACKOFF_MS = 1000;
const MAX_BACKOFF_MS = 30_000;
const ACK_TIMEOUT_MS = 8000;

/**
 * Lightweight Engine.IO v4 / Socket.IO v4 WebSocket client for the `/widget` namespace.
 * Keeps the main widget bundle far under the 50 KB gzipped budget (docs/09-widget-sdk.md §5).
 */
export class WidgetSocketClient {
  private ws: WebSocket | null = null;
  private sessionToken: string | null = null;
  private isConnected = false;
  private hasConnectedOnce = false;
  private closedManually = false;
  private reconnectAttempts = 0;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private ackCounter = 1;
  private readonly pendingAcks = new Map<number, PendingAck>();

  constructor(
    private readonly apiBaseUrl: string,
    private readonly callbacks: WidgetSocketCallbacks,
    private readonly webSocketFactory?: (url: string) => WebSocket,
  ) {}

  get connected(): boolean {
    return this.isConnected;
  }

  connect(sessionToken: string): void {
    this.sessionToken = sessionToken;
    this.closedManually = false;
    this.openSocket();
  }

  disconnect(): void {
    this.closedManually = true;
    this.isConnected = false;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this.rejectAllPendingAcks('Socket disconnected');
    if (this.ws) {
      try {
        this.ws.close();
      } catch {
        // Ignore close errors
      }
      this.ws = null;
    }
  }

  emit(event: string, payload?: unknown): void {
    if (!this.ws || !this.isConnected) {
      return;
    }
    const frame = payload === undefined ? [event] : [event, payload];
    this.ws.send(`42${NAMESPACE},${JSON.stringify(frame)}`);
  }

  emitWithAck<T = unknown>(event: string, payload: unknown): Promise<T> {
    if (!this.ws || !this.isConnected) {
      return Promise.reject(new Error('socket_not_connected'));
    }

    const ackId = this.ackCounter++;
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pendingAcks.delete(ackId);
        reject(new Error('socket_ack_timeout'));
      }, ACK_TIMEOUT_MS);

      this.pendingAcks.set(ackId, {
        resolve: resolve as (v: unknown) => void,
        reject,
        timer,
      });

      this.ws?.send(`42${NAMESPACE},${ackId}${JSON.stringify([event, payload])}`);
    });
  }

  private openSocket(): void {
    if (!this.sessionToken || this.closedManually) {
      return;
    }
    if (typeof WebSocket === 'undefined' && !this.webSocketFactory) {
      return;
    }

    const wsBase = this.apiBaseUrl.replace(/^http/i, 'ws').replace(/\/+$/, '');
    const url = `${wsBase}/socket.io/?EIO=4&transport=websocket`;

    try {
      const ws = this.webSocketFactory ? this.webSocketFactory(url) : new WebSocket(url);
      this.ws = ws;

      ws.onmessage = (evt: MessageEvent) => {
        if (typeof evt.data === 'string') {
          this.handleFrame(evt.data);
        }
      };

      ws.onclose = () => {
        const wasConnected = this.isConnected;
        this.isConnected = false;
        this.ws = null;
        this.rejectAllPendingAcks('Socket closed');
        if (wasConnected) {
          this.callbacks.onDisconnect?.();
        }
        if (!this.closedManually) {
          this.scheduleReconnect();
        }
      };

      ws.onerror = () => {
        // Close event follows and triggers backoff reconnect
      };
    } catch {
      this.scheduleReconnect();
    }
  }

  private handleFrame(raw: string): void {
    // Engine.IO open packet -> send Socket.IO namespace CONNECT with auth payload
    if (raw.startsWith('0')) {
      this.ws?.send(`40${NAMESPACE},${JSON.stringify({ session_token: this.sessionToken })}`);
      return;
    }

    // Engine.IO ping -> respond with pong
    if (raw === '2') {
      this.ws?.send('3');
      return;
    }

    // Socket.IO namespace CONNECTED: `40/widget,{...}`
    if (raw.startsWith(`40${NAMESPACE}`)) {
      const isReconnect = this.hasConnectedOnce;
      this.hasConnectedOnce = true;
      this.isConnected = true;
      this.reconnectAttempts = 0;
      if (isReconnect) {
        this.callbacks.onReconnect?.();
      } else {
        this.callbacks.onConnect?.();
      }
      return;
    }

    // Socket.IO namespace CONNECT_ERROR: `44/widget,{"message":"token_expired"}`
    if (raw.startsWith(`44${NAMESPACE}`)) {
      const jsonPart = raw.slice(`44${NAMESPACE},`.length);
      let code = 'unauthenticated';
      try {
        const parsed = JSON.parse(jsonPart) as { message?: string };
        if (parsed.message) code = parsed.message;
      } catch {
        // Keep default code
      }
      this.callbacks.onAuthError?.(code);
      return;
    }

    // Socket.IO ACK: `43/widget,<id>[payload]`
    if (raw.startsWith(`43${NAMESPACE},`)) {
      const rest = raw.slice(`43${NAMESPACE},`.length);
      const bracketIdx = rest.indexOf('[');
      if (bracketIdx > 0) {
        const ackId = Number(rest.slice(0, bracketIdx));
        const pending = this.pendingAcks.get(ackId);
        if (pending) {
          clearTimeout(pending.timer);
          this.pendingAcks.delete(ackId);
          try {
            const parsed = JSON.parse(rest.slice(bracketIdx)) as unknown[];
            pending.resolve(parsed[0]);
          } catch {
            pending.resolve(undefined);
          }
        }
      }
      return;
    }

    // Socket.IO EVENT: `42/widget,["event",payload]`
    if (raw.startsWith(`42${NAMESPACE},`)) {
      const rest = raw.slice(`42${NAMESPACE},`.length);
      const bracketIdx = rest.indexOf('[');
      if (bracketIdx >= 0) {
        try {
          const parsed = JSON.parse(rest.slice(bracketIdx)) as [string, unknown];
          if (typeof parsed[0] === 'string') {
            this.callbacks.onEvent?.(parsed[0], parsed[1]);
          }
        } catch {
          // Ignore malformed event frames
        }
      }
    }
  }

  private scheduleReconnect(): void {
    if (this.reconnectTimer || this.closedManually) {
      return;
    }
    const delay = Math.min(INITIAL_BACKOFF_MS * 2 ** this.reconnectAttempts, MAX_BACKOFF_MS);
    this.reconnectAttempts++;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.openSocket();
    }, delay);
  }

  private rejectAllPendingAcks(reason: string): void {
    for (const [id, pending] of this.pendingAcks.entries()) {
      clearTimeout(pending.timer);
      pending.reject(new Error(reason));
      this.pendingAcks.delete(id);
    }
  }
}
