import { WidgetApiClient } from './api.client';
import { WidgetEventEmitter } from './events.emitter';
import { MAX_OUTBOX_ITEMS, MessageQueueService } from './message-queue.service';
import { SessionService, type StorageLike } from './session.service';
import { WidgetSocketClient } from './socket.client';
import { createWidgetController, resolveWidgetLocale } from './widget.controller';

function createMemoryStorage(): StorageLike {
  const map = new Map<string, string>();
  return {
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => {
      map.set(k, v);
    },
    removeItem: (k) => {
      map.delete(k);
    },
  };
}

function mockJsonResponse(body: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    statusText: status >= 400 ? 'Error' : 'OK',
    json: () => Promise.resolve(body),
  } as unknown as Response;
}

describe('FR-INT-003 / T1.6.3 & T1.6.6 Widget controller, outbox, socket reconnect, and JS API', () => {
  it('resolves supported locales and falls back to vi', () => {
    expect(resolveWidgetLocale('en')).toBe('en');
    expect(resolveWidgetLocale('vi-VN')).toBe('vi');
    expect(resolveWidgetLocale('fr')).toBe('vi');
  });

  it('persists offline outbox (max 20, deduplicated) and rotates visitor_id on logout', () => {
    const local = createMemoryStorage();
    const session = createMemoryStorage();
    const sessionSvc = new SessionService(local, session);
    const v1 = sessionSvc.getOrCreateVisitorId();
    expect(sessionSvc.getOrCreateVisitorId()).toBe(v1);

    sessionSvc.saveSessionToken('tok_123', 3600);
    expect(sessionSvc.getSessionToken()).toBe('tok_123');

    const v2 = sessionSvc.logoutAndRotateVisitor();
    expect(v2).not.toBe(v1);
    expect(sessionSvc.getSessionToken()).toBeNull();

    const queue = new MessageQueueService(local);
    for (let i = 0; i < MAX_OUTBOX_ITEMS + 5; i++) {
      queue.enqueue({
        client_message_id: `cid-${i}`,
        content: `msg ${i}`,
        attachment_ids: [],
        created_at: new Date().toISOString(),
      });
    }
    // Dedupe same id
    queue.enqueue({
      client_message_id: `cid-${MAX_OUTBOX_ITEMS + 4}`,
      content: 'dup',
      attachment_ids: [],
      created_at: new Date().toISOString(),
    });
    expect(queue.list()).toHaveLength(MAX_OUTBOX_ITEMS);
    queue.remove(`cid-${MAX_OUTBOX_ITEMS + 4}`);
    expect(queue.list()).toHaveLength(MAX_OUTBOX_ITEMS - 1);
  });

  it('handles full lifecycle: consent gating, init, sendMessage + REST fallback + retry, socket events, CustomEvents, and logout', async () => {
    const local = createMemoryStorage();
    const session = createMemoryStorage();
    let failNextSends = 2;

    const mockFetch = jest.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url =
        typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.endsWith('/api/v1/widget/sessions')) {
        return Promise.resolve(
          mockJsonResponse(
            {
              success: true,
              data: {
                session_token: 'jwt_widget_1',
                expires_in: 86400,
                contact: {
                  id: 'c1',
                  name: 'An',
                  email: 'an@example.com',
                  is_identity_verified: true,
                },
                channel: {
                  id: 'ch1',
                  name: 'KConnect Help',
                  is_online: true,
                  widget_settings: {
                    primary_color: '#1D4ED8',
                    position: 'right',
                    greeting: 'Welcome!',
                    offline_message: 'Offline',
                    launcher_label: 'Help',
                    show_agent_avatars: true,
                  },
                },
                ticket: null,
                unread_count: 0,
              },
            },
            200,
          ),
        );
      }
      if (url.endsWith('/api/v1/widget/tickets/current/messages') && init?.method === 'POST') {
        const rawBody = typeof init.body === 'string' ? init.body : '{}';
        const body = JSON.parse(rawBody) as {
          content: string;
          client_message_id: string;
        };
        if (failNextSends > 0) {
          failNextSends--;
          return Promise.resolve(
            mockJsonResponse(
              {
                success: false,
                error: { code: 'internal_error', message: 'Boom' },
              },
              500,
            ),
          );
        }
        return Promise.resolve(
          mockJsonResponse(
            {
              success: true,
              data: {
                ticket: { id: 't1', code: 'KC-000001', status: 'new' },
                message: {
                  id: 'm1',
                  ticket_id: 't1',
                  sender_type: 'contact',
                  type: 'text',
                  content: body.content,
                  attachment_ids: [],
                  client_message_id: body.client_message_id,
                  delivery_status: 'sent',
                  created_at: '2026-12-15T01:00:00.000Z',
                },
              },
            },
            201,
          ),
        );
      }
      if (url.includes('/api/v1/widget/tickets/current/messages?after_id=')) {
        return Promise.resolve(
          mockJsonResponse(
            {
              success: true,
              data: [
                {
                  id: 'm2',
                  ticket_id: 't1',
                  sender_type: 'agent',
                  type: 'text',
                  content: 'Recovered after reconnect',
                  attachment_ids: [],
                  client_message_id: null,
                  delivery_status: 'sent',
                  created_at: '2026-12-15T01:01:00.000Z',
                },
              ],
            },
            200,
          ),
        );
      }
      if (url.endsWith('/api/v1/widget/tickets/current/read')) {
        return Promise.resolve(
          mockJsonResponse({ success: true, data: { marked_count: 1, unread_count: 0 } }, 200),
        );
      }
      if (url.endsWith('/api/v1/widget/offline-messages')) {
        return Promise.resolve(
          mockJsonResponse(
            {
              success: true,
              data: { accepted: true, ticket: { id: 't2', code: 'KC-000002', status: 'new' } },
            },
            201,
          ),
        );
      }
      if (url.includes('/api/v1/kb/public/suggest')) {
        expect(url).toContain('channel_token=ch_pub_12345678');
        return Promise.resolve(
          mockJsonResponse(
            {
              success: true,
              data: [
                {
                  id: '6571a0ee0000000000000099',
                  slug: 'vat-invoice',
                  title: 'Download VAT invoice',
                  excerpt: 'Open billing settings to download.',
                  url: 'https://help.kconnect.test/help/vat-invoice',
                },
              ],
            },
            200,
          ),
        );
      }
      return Promise.resolve(mockJsonResponse({ success: true, data: {} }, 200));
    });

    // Fake WebSocket capturing Engine.IO v4 / Socket.IO v4 frames
    interface FakeSocketHandle {
      onmessage?: (e: MessageEvent) => void;
      onclose?: () => void;
    }
    const sentFrames: string[] = [];
    const socketBox: { current: FakeSocketHandle | null } = { current: null };
    const fakeWsFactory = () => {
      const handle: FakeSocketHandle & { send: (data: string) => void; close: () => void } = {
        send: (data: string) => {
          sentFrames.push(data);
        },
        close: () => {
          handle.onclose?.();
        },
      };
      socketBox.current = handle;
      return handle as unknown as WebSocket;
    };

    const emitter = new WidgetEventEmitter();
    const domEvents: string[] = [];
    window.addEventListener('kconnect:ready', () => domEvents.push('ready'));
    window.addEventListener('kconnect:open', () => domEvents.push('open'));
    window.addEventListener('kconnect:message_received', () => domEvents.push('message_received'));

    const apiClient = new WidgetApiClient('http://localhost:4000', mockFetch);
    const controller = createWidgetController({
      apiBaseUrl: 'http://localhost:4000',
      apiClient,
      sessionService: new SessionService(local, session),
      queueService: new MessageQueueService(local),
      emitter,
      socketClient: undefined,
      locale: 'en',
    });

    // Test consent gating: requires_consent delays session creation until consent(true)
    await controller.dispatch('init', { channel_token: 'ch_pub_12345678', requires_consent: true });
    expect(controller.getState().ready).toBe(false);
    await controller.dispatch('consent', true);
    expect(controller.getState().ready).toBe(true);
    expect(domEvents).toContain('ready');

    // Open / close / toggle / hide / show / setPrefill
    controller.dispatch('open');
    expect(controller.getState().is_open).toBe(true);
    controller.dispatch('close');
    expect(controller.getState().is_open).toBe(false);
    controller.dispatch('toggle');
    expect(controller.getState().is_open).toBe(true);
    controller.dispatch('setPrefill', 'Hello draft');
    expect(controller.getState().prefill).toBe('Hello draft');

    // First send fails -> marked failed in UI and retained in outbox; retry succeeds!
    await controller.sendMessage('My first message');
    const failedMsg = controller.getState().messages[0];
    expect(failedMsg?.delivery_status).toBe('failed');
    await controller.retryMessage(failedMsg!.client_message_id!);
    expect(controller.getState().messages[0]?.delivery_status).toBe('sent');
    expect(controller.getState().ticket_id).toBe('t1');

    // Offline message submission
    const ok = await controller.submitOfflineMessage({
      name: 'An',
      email: 'an@example.com',
      message: 'Call me back',
    });
    expect(ok).toBe(true);
    expect(controller.getState().offline_submitted).toBe(true);

    // KB suggestions populate after debounce when typing question
    controller.suggestKb('download vat invoice');
    await new Promise((resolve) => setTimeout(resolve, 320));
    expect(controller.getState().kb_suggestions).toHaveLength(1);
    expect(controller.getState().kb_suggestions[0]?.slug).toBe('vat-invoice');

    // Direct SocketClient protocol handshake + ping/pong + reconnect test
    let reconnected = false;
    const sockEvents: string[] = [];
    const sock = new WidgetSocketClient(
      'http://localhost:4000',
      {
        onConnect: () => sockEvents.push('connect'),
        onReconnect: () => {
          reconnected = true;
        },
        onEvent: (evt) => sockEvents.push(evt),
      },
      fakeWsFactory,
    );
    sock.connect('jwt_widget_1');
    socketBox.current?.onmessage?.({ data: '0{"sid":"abc"}' } as MessageEvent);
    expect(sentFrames[0]).toContain('40/widget,{"session_token":"jwt_widget_1"}');
    socketBox.current?.onmessage?.({ data: '40/widget,{"sid":"ns1"}' } as MessageEvent);
    socketBox.current?.onmessage?.({ data: '2' } as MessageEvent);
    expect(sentFrames).toContain('3');
    socketBox.current?.onmessage?.({
      data: '42/widget,["message.created",{"message":{"id":"m9"}}]',
    } as MessageEvent);
    expect(sockEvents).toEqual(['connect', 'message.created']);
    socketBox.current?.onmessage?.({ data: '40/widget,{"sid":"ns2"}' } as MessageEvent);
    expect(reconnected).toBe(true);
    sock.disconnect();

    // Logout clears state
    controller.dispatch('logout');
    expect(controller.getState().ready).toBe(false);
    expect(controller.getState().messages).toHaveLength(0);
    controller.destroy();
  });
});
