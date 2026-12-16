import { WidgetApiClient, WidgetApiError } from '../core/api.client';
import { createWidgetController } from '../core/widget.controller';
import type { WidgetSocketClient } from '../core/socket.client';
import { appendSafeMessageContent } from './dom.util';
import { WidgetViewComponent } from './widget-view.component';

describe('FR-INT-003, NFR-UX-002 & T1.6.4/T1.6.7 Shadow DOM Widget UI, XSS safety & a11y', () => {
  afterEach(() => {
    document.body.textContent = '';
  });

  it.each(['workspace_suspended', 'quota_exceeded'])(
    'shows the offline notice and blocks submission for %s',
    async (code) => {
      const apiClient = new WidgetApiClient('http://localhost:4000');
      const create = jest.spyOn(apiClient, 'createSession');
      if (code === 'workspace_suspended') {
        create.mockRejectedValue(new WidgetApiError({ status: 403, code, message: 'Paused' }));
      } else {
        create.mockResolvedValue({
          session_token: 'test-quota',
          expires_in: 300,
          contact: { id: 'contact', name: null, email: null, is_identity_verified: false },
          channel: {
            id: 'channel',
            name: 'Shop',
            is_online: false,
            offline_reason: 'quota_exceeded',
            widget_settings: {
              primary_color: '#112233',
              position: 'right',
              greeting: 'Hi',
              offline_message: 'Leave a message',
              launcher_label: 'Chat',
              show_agent_avatars: false,
            },
          },
          ticket: null,
          unread_count: 0,
        });
      }
      const controller = createWidgetController({ locale: 'vi', apiClient });
      const view = new WidgetViewComponent(controller, document.body);
      const shadow = view.getShadowRoot();
      await controller.init({ channel_token: 'ch_pub_test123456', locale: 'vi' });
      controller.dispatch('open');
      expect(controller.getState().is_online).toBe(false);
      expect(shadow.querySelector('.kc-body')?.textContent).toContain('Vui lòng thử lại sau');
      expect(shadow.querySelector<HTMLElement>('.kc-composer')?.style.display).toBe('none');
      if (code === 'quota_exceeded')
        expect(shadow.querySelector<HTMLButtonElement>('.kc-offline-form button')?.disabled).toBe(
          true,
        );
      else expect(shadow.querySelector('form.kc-offline-form')).toBeNull();
      view.destroy();
      controller.destroy();
    },
  );

  it('auto-links https URLs safely and blocks javascript: / HTML XSS payloads', () => {
    const el = document.createElement('div');
    appendSafeMessageContent(
      el,
      'Visit https://kconnect.example.com/help or <img src=x onerror=alert(1)> javascript:alert(2)',
    );

    expect(el.querySelectorAll('img')).toHaveLength(0);
    expect(el.querySelectorAll('script')).toHaveLength(0);
    const links = el.querySelectorAll('a');
    expect(links).toHaveLength(1);
    expect(links[0]?.href).toBe('https://kconnect.example.com/help');
    expect(links[0]?.rel).toBe('noopener noreferrer nofollow');
    expect(links[0]?.target).toBe('_blank');
    expect(el.textContent).toContain('<img src=x onerror=alert(1)>');
  });

  it('renders inside Shadow DOM with role=dialog, aria-live, ESC close, and safe text rendering', () => {
    const controller = createWidgetController({ locale: 'vi' });
    const view = new WidgetViewComponent(controller, document.body);
    const shadow = view.getShadowRoot();

    const launcher = shadow.querySelector<HTMLButtonElement>('.kc-launcher');
    const panel = shadow.querySelector<HTMLDivElement>('.kc-panel');
    const body = shadow.querySelector<HTMLDivElement>('.kc-body');

    expect(launcher).not.toBeNull();
    expect(panel?.getAttribute('role')).toBe('dialog');
    expect(panel?.getAttribute('aria-modal')).toBe('true');
    expect(body?.getAttribute('aria-live')).toBe('polite');
    expect(panel?.style.display).toBe('none');

    // Click launcher -> opens dialog
    launcher?.click();
    expect(panel?.style.display).toBe('flex');

    // Press ESC inside panel -> closes dialog
    panel?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(panel?.style.display).toBe('none');
    expect(controller.getState().is_open).toBe(false);

    view.destroy();
    controller.destroy();
  });

  it('renders pre-chat form with topic selection for anonymous visitors and carries topic into first message (FR-CLS-003)', async () => {
    const mockSocket = {
      connected: false,
      connect: jest.fn(),
      disconnect: jest.fn(),
      emit: jest.fn(),
      emitWithAck: jest.fn(),
    } as unknown as WidgetSocketClient;

    const apiClient = new WidgetApiClient('http://localhost:4000');
    jest.spyOn(apiClient, 'createSession').mockResolvedValue({
      session_token: 'sess-tok-prechat',
      expires_in: 86_400,
      contact: { id: 'c1', name: null, email: null, is_identity_verified: false },
      channel: {
        id: 'ch1',
        name: 'Support',
        is_online: true,
        widget_settings: {
          primary_color: '#1d4ed8',
          position: 'right',
          greeting: 'Welcome!',
          offline_message: 'Offline',
          launcher_label: 'Chat',
          show_agent_avatars: true,
          pre_chat_form: {
            is_enabled: true,
            fields: [
              { key: 'name', label: 'Name', type: 'text', required: true },
              { key: 'email', label: 'Email', type: 'email', required: true },
              {
                key: 'topic',
                label: 'Topic',
                type: 'select',
                required: true,
                options: ['Billing', 'Technical'],
              },
            ],
            topic_category_map: { Billing: '6571a0ee0000000000000099' },
          },
        },
      },
      ticket: null,
      unread_count: 0,
    });
    const patchSpy = jest.spyOn(apiClient, 'patchContact').mockResolvedValue();
    const sendSpy = jest.spyOn(apiClient, 'sendMessage').mockResolvedValue({
      message: {
        id: 'm1',
        client_message_id: 'cid-1',
        sender_type: 'contact',
        type: 'text',
        content: 'Need invoice help',
        attachment_ids: [],
        delivery_status: 'sent',
        created_at: new Date().toISOString(),
      },
      ticket: { id: 't1', code: 'KC-000101', status: 'new' },
    });

    const controller = createWidgetController({
      locale: 'en',
      apiClient,
      socketClient: mockSocket,
    });
    const view = new WidgetViewComponent(controller, document.body);
    const shadow = view.getShadowRoot();

    await controller.init({ channel_token: 'ch_pub_test123456' });
    controller.dispatch('open');

    const preChatForm = shadow.querySelector<HTMLFormElement>('[data-testid="kc-prechat-form"]');
    expect(preChatForm).not.toBeNull();
    expect(preChatForm?.querySelector('.kc-honeypot')).not.toBeNull();

    const nameInput = preChatForm!.querySelector<HTMLInputElement>('input[name="name"]')!;
    const emailInput = preChatForm!.querySelector<HTMLInputElement>('input[name="email"]')!;
    const topicSelect = preChatForm!.querySelector<HTMLSelectElement>('select[name="topic"]')!;
    nameInput.value = 'Minh';
    emailInput.value = 'minh@example.com';
    topicSelect.value = 'Billing';

    preChatForm!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await Promise.resolve();
    await Promise.resolve();

    expect(patchSpy).toHaveBeenCalledWith({ name: 'Minh', email: 'minh@example.com' });
    expect(controller.getState().prechat_completed).toBe(true);
    expect(controller.getState().selected_topic).toBe('Billing');

    // Sending first message carries topic to server for category mapping
    await controller.sendMessage('Need invoice help');
    expect(sendSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        content: 'Need invoice help',
        topic: 'Billing',
      }),
    );

    view.destroy();
    controller.destroy();
  });

  it('skips pre-chat form when visitor is already identified', async () => {
    const mockSocket = {
      connected: false,
      connect: jest.fn(),
      disconnect: jest.fn(),
      emit: jest.fn(),
      emitWithAck: jest.fn(),
    } as unknown as WidgetSocketClient;

    const apiClient = new WidgetApiClient('http://localhost:4000');
    jest.spyOn(apiClient, 'createSession').mockResolvedValue({
      session_token: 'sess-tok-verified',
      expires_in: 86_400,
      contact: { id: 'c2', name: 'An', email: 'an@example.com', is_identity_verified: true },
      channel: {
        id: 'ch1',
        name: 'Support',
        is_online: true,
        widget_settings: {
          primary_color: '#1d4ed8',
          position: 'right',
          greeting: 'Welcome!',
          offline_message: 'Offline',
          launcher_label: 'Chat',
          show_agent_avatars: true,
          pre_chat_form: {
            is_enabled: true,
            fields: [
              {
                key: 'topic',
                label: 'Topic',
                type: 'select',
                required: true,
                options: ['Billing'],
              },
            ],
          },
        },
      },
      ticket: null,
      unread_count: 0,
    });

    const controller = createWidgetController({
      locale: 'en',
      apiClient,
      socketClient: mockSocket,
    });
    const view = new WidgetViewComponent(controller, document.body);
    const shadow = view.getShadowRoot();

    await controller.init({
      channel_token: 'ch_pub_test123456',
      identity: { external_id: 'u_42', email: 'an@example.com', hash: 'abc' },
    });
    controller.dispatch('open');

    expect(shadow.querySelector('[data-testid="kc-prechat-form"]')).toBeNull();
    expect(controller.getState().prechat_completed).toBe(true);

    view.destroy();
    controller.destroy();
  });

  it('renders accessible 1-5 star CSAT card when ticket is resolved and submits rating (E2E-06)', async () => {
    const mockSocket = {
      connected: false,
      connect: jest.fn(),
      disconnect: jest.fn(),
      emit: jest.fn(),
      emitWithAck: jest.fn(),
    } as unknown as WidgetSocketClient;

    const apiClient = new WidgetApiClient('http://localhost:4000');
    jest.spyOn(apiClient, 'createSession').mockResolvedValue({
      session_token: 'sess-tok-csat',
      expires_in: 86_400,
      contact: { id: 'c3', name: 'Hoa', email: 'hoa@example.com', is_identity_verified: false },
      channel: {
        id: 'ch1',
        name: 'Support',
        is_online: true,
        widget_settings: {
          primary_color: '#1d4ed8',
          position: 'right',
          greeting: 'Welcome!',
          offline_message: 'Offline',
          launcher_label: 'Chat',
          show_agent_avatars: true,
        },
      },
      ticket: {
        id: '6571a0ee0000000000000088',
        code: 'KC-000088',
        status: 'resolved',
        unread_contact_count: 0,
      },
      unread_count: 0,
    });
    jest.spyOn(apiClient, 'getCurrentTicket').mockResolvedValue({
      ticket: {
        id: '6571a0ee0000000000000088',
        code: 'KC-000088',
        status: 'resolved',
        unread_contact_count: 0,
      },
      messages: [],
    });
    const csatSpy = jest.spyOn(apiClient, 'submitCsat').mockResolvedValue({ id: 'cs1', rating: 5 });

    const controller = createWidgetController({
      locale: 'en',
      apiClient,
      socketClient: mockSocket,
    });
    const view = new WidgetViewComponent(controller, document.body);
    const shadow = view.getShadowRoot();

    await controller.init({ channel_token: 'ch_pub_test123456' });
    controller.dispatch('open');

    const card = shadow.querySelector<HTMLElement>('[data-testid="kc-csat-card"]');
    expect(card).not.toBeNull();

    const star5 = card!.querySelector<HTMLButtonElement>('button[data-rating="5"]')!;
    star5.click();
    const textarea = card!.querySelector<HTMLTextAreaElement>('textarea')!;
    textarea.value = 'Very helpful!';
    const submitBtn = card!.querySelector<HTMLButtonElement>('button.kc-btn')!;
    submitBtn.click();

    await Promise.resolve();
    await Promise.resolve();

    expect(csatSpy).toHaveBeenCalledWith({
      ticket_id: '6571a0ee0000000000000088',
      rating: 5,
      comment: 'Very helpful!',
    });
    expect(controller.getState().csat_submitted).toBe(true);

    view.destroy();
    controller.destroy();
  });
});
