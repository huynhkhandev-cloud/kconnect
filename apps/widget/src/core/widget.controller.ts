import type {
  KConnectWidgetSettings,
  WidgetEventHandler,
  WidgetEventName,
  WidgetIdentityConfig,
  WidgetMessageItem,
  WidgetPublicState,
  WidgetThemeSettings,
} from '../widget-global.types';
import { WidgetApiClient, WidgetApiError } from './api.client';
import { reportWidgetError } from './error-reporter.util';
import { WidgetEventEmitter } from './events.emitter';
import { getWidgetDictionary, resolveWidgetLocale } from './i18n.service';
import { MessageQueueService } from './message-queue.service';
import {
  loadProactiveHistory,
  saveProactiveHistory,
  selectEligibleProactiveTrigger,
} from './proactive-triggers.util';
import { SessionService, generateUuidV4 } from './session.service';
import { WidgetSocketClient } from './socket.client';

const DEFAULT_THEME: WidgetThemeSettings = {
  primary_color: '#2563EB',
  position: 'right',
  greeting: '',
  offline_message: '',
  launcher_label: 'Chat',
  show_agent_avatars: true,
};

export interface WidgetControllerDeps {
  apiBaseUrl?: string;
  apiClient?: WidgetApiClient;
  sessionService?: SessionService;
  queueService?: MessageQueueService;
  emitter?: WidgetEventEmitter;
  socketClient?: WidgetSocketClient;
  locale?: string;
}

export type WidgetStateListener = (state: WidgetPublicState) => void;

export interface WidgetController {
  dispatch(command: string, ...args: unknown[]): unknown;
  getState(): WidgetPublicState;
  subscribe(listener: WidgetStateListener): () => void;
  init(settings: KConnectWidgetSettings): Promise<void>;
  sendMessage(content: string, attachmentIds?: string[]): Promise<void>;
  retryMessage(clientMessageId: string): Promise<void>;
  submitOfflineMessage(payload: {
    name: string;
    email: string;
    message: string;
    website?: string;
  }): Promise<boolean>;
  submitPreChat(payload: {
    name?: string;
    email?: string;
    phone?: string;
    topic?: string;
    custom_fields?: Record<string, unknown>;
    website?: string;
  }): Promise<boolean>;
  submitCsat(rating: number, comment?: string): Promise<boolean>;
  dismissProactive(): void;
  suggestKb(query: string): void;
  uploadAttachment(file: File): Promise<{ id: string; original_name: string }>;
  notifyTyping(isTyping: boolean): void;
  markLatestRead(): Promise<void>;
  destroy(): void;
}

export { resolveWidgetLocale } from './i18n.service';
export type { WidgetPublicState as WidgetState } from '../widget-global.types';

function mergeMessages(
  existing: WidgetMessageItem[],
  incoming: WidgetMessageItem[],
): WidgetMessageItem[] {
  const byKey = new Map<string, WidgetMessageItem>();
  for (const m of existing) {
    byKey.set(m.client_message_id ?? m.id, m);
  }
  for (const m of incoming) {
    const key = m.client_message_id ?? m.id;
    const prev = byKey.get(key);
    byKey.set(key, prev ? { ...prev, ...m } : m);
  }
  return Array.from(byKey.values()).sort((a, b) => a.created_at.localeCompare(b.created_at));
}

export function createWidgetController(deps: WidgetControllerDeps = {}): WidgetController {
  const apiBaseUrl = deps.apiBaseUrl ?? '';
  const emitter = deps.emitter ?? new WidgetEventEmitter();
  const sessionService = deps.sessionService ?? new SessionService();
  const queueService = deps.queueService ?? new MessageQueueService();
  const apiClient = deps.apiClient ?? new WidgetApiClient(apiBaseUrl);

  const initialLocale = resolveWidgetLocale(deps.locale);
  const initialDict = getWidgetDictionary(initialLocale);

  let state: WidgetPublicState = {
    is_open: false,
    is_visible: true,
    unread_count: 0,
    is_online: true,
    ticket_id: null,
    ticket_code: null,
    ticket_status: null,
    locale: initialLocale,
    ready: false,
    consent_granted: true,
    typing_actor_name: null,
    error_message: null,
    offline_submitted: false,
    prefill: '',
    messages: [],
    theme: {
      ...DEFAULT_THEME,
      greeting: initialDict.defaultGreeting,
      offline_message: initialDict.defaultOfflineMessage,
    },
    channel_name: 'Support',
    contact_name: null,
    contact_email: null,
    contact_verified: false,
    prechat_completed: false,
    selected_topic: null,
    pending_custom_fields: {},
    csat_submitted: false,
    proactive_banner: null,
    kb_suggestions: [],
  };

  let activeSettings: KConnectWidgetSettings | null = null;
  let lastTypingSentAt = 0;
  let typingClearTimer: ReturnType<typeof setTimeout> | null = null;
  let kbSuggestTimer: ReturnType<typeof setTimeout> | null = null;
  let kbSuggestSeq = 0;
  const stateListeners = new Set<WidgetStateListener>();
  const proactiveTimers: Array<ReturnType<typeof setTimeout>> = [];
  const initTimestampMs = Date.now();

  const clearProactiveTimers = (): void => {
    while (proactiveTimers.length > 0) {
      const t = proactiveTimers.pop();
      if (t) clearTimeout(t);
    }
  };

  const proactiveStorageKey = (): string =>
    `kconnect_proactive_${activeSettings?.channel_token ?? 'default'}`;

  const evaluateAndDisplayProactive = async (): Promise<void> => {
    const rules = state.theme.proactive_triggers ?? [];
    if (rules.length === 0 || !state.ready || state.proactive_banner) return;

    const pageUrl = typeof window !== 'undefined' ? window.location.href : '';
    const elapsedSeconds = Math.floor((Date.now() - initTimestampMs) / 1000);
    const history = loadProactiveHistory(proactiveStorageKey());

    const candidate = selectEligibleProactiveTrigger({
      rules,
      pageUrl,
      elapsedSeconds,
      isReturningVisitor: Boolean(state.contact_verified || state.ticket_id),
      consentGranted: state.consent_granted,
      isOpen: state.is_open,
      hasActiveTicket: Boolean(state.ticket_id),
      isOnline: state.is_online,
      history,
    });
    if (!candidate) return;

    try {
      const validation = await apiClient.validateProactiveTrigger({
        trigger_id: candidate.id,
        page_url: pageUrl,
      });
      if (!validation.allowed || !validation.message) return;

      const prev = history[candidate.id];
      history[candidate.id] = {
        count: (prev?.count ?? 0) + 1,
        last_shown_at_ms: Date.now(),
        dismissed: false,
      };
      saveProactiveHistory(proactiveStorageKey(), history);
      setState({
        proactive_banner: { trigger_id: candidate.id, message: validation.message },
      });
    } catch {
      // Non-fatal proactive check failure
    }
  };

  const scheduleProactiveEvaluation = (): void => {
    clearProactiveTimers();
    const rules = state.theme.proactive_triggers ?? [];
    if (rules.length === 0 || !state.consent_granted || state.is_open || state.ticket_id) {
      return;
    }
    const delays = Array.from(
      new Set(rules.filter((r) => r.is_active).map((r) => r.delay_seconds)),
    );
    for (const delaySec of delays) {
      const timer = setTimeout(
        () => {
          void evaluateAndDisplayProactive();
        },
        Math.max(0, delaySec) * 1000,
      );
      proactiveTimers.push(timer);
    }
  };

  const setState = (patch: Partial<WidgetPublicState>): void => {
    const prevUnread = state.unread_count;
    const prevOnline = state.is_online;
    state = { ...state, ...patch };
    for (const listener of Array.from(stateListeners)) {
      listener(state);
    }
    if (patch.unread_count !== undefined && patch.unread_count !== prevUnread) {
      emitter.emit('unread_count_changed', { unread_count: state.unread_count });
    }
    if (patch.is_online !== undefined && patch.is_online !== prevOnline) {
      emitter.emit('availability_changed', { is_online: state.is_online });
    }
  };

  const handleSocketEvent = (eventName: string, payload: unknown): void => {
    if (eventName === 'message.created' && typeof payload === 'object' && payload !== null) {
      const msg = (payload as { message?: WidgetMessageItem }).message;
      if (!msg) return;
      const merged = mergeMessages(state.messages, [msg]);
      const isFromAgent = msg.sender_type === 'agent' || msg.sender_type === 'bot';
      const nextUnread =
        isFromAgent && !state.is_open ? state.unread_count + 1 : state.unread_count;

      setState({
        messages: merged,
        unread_count: nextUnread,
        typing_actor_name: isFromAgent ? null : state.typing_actor_name,
      });

      if (isFromAgent) {
        emitter.emit('message_received', msg);
        if (state.is_open) {
          void markLatestRead();
        }
      }
      return;
    }

    if (eventName === 'message.updated' && typeof payload === 'object' && payload !== null) {
      const upd = payload as {
        message_ids?: string[];
        delivery_status?: WidgetMessageItem['delivery_status'];
      };
      if (!upd.message_ids || !upd.delivery_status) return;
      const idSet = new Set(upd.message_ids);
      setState({
        messages: state.messages.map((m) =>
          idSet.has(m.id) ? { ...m, delivery_status: upd.delivery_status! } : m,
        ),
      });
      return;
    }

    if (eventName === 'typing.started' && typeof payload === 'object' && payload !== null) {
      const actor = (payload as { actor?: { name?: string } }).actor;
      setState({ typing_actor_name: actor?.name ?? state.channel_name });
      if (typingClearTimer) clearTimeout(typingClearTimer);
      typingClearTimer = setTimeout(() => {
        setState({ typing_actor_name: null });
      }, 6500);
      return;
    }

    if (eventName === 'typing.stopped') {
      if (typingClearTimer) clearTimeout(typingClearTimer);
      setState({ typing_actor_name: null });
      return;
    }

    if (eventName === 'ticket.resolved') {
      setState({ ticket_status: 'resolved' });
      emitter.emit('ticket_resolved', payload);
      return;
    }

    if (eventName === 'ticket.updated' && typeof payload === 'object' && payload !== null) {
      const upd = payload as { status?: string };
      if (upd.status) {
        setState({ ticket_status: upd.status });
      }
    }
  };

  const recoverGapsAndFlush = async (): Promise<void> => {
    const serverMessages = state.messages.filter((m) => !m.id.startsWith('tmp_'));
    const lastServerMsg = serverMessages[serverMessages.length - 1];
    if (lastServerMsg) {
      try {
        const missed = await apiClient.listMessagesAfter(lastServerMsg.id);
        if (missed.length > 0) {
          setState({ messages: mergeMessages(state.messages, missed) });
        }
      } catch {
        // Ignore transient gap-recovery failure
      }
    }
    await flushOutbox();
  };

  const socketClient =
    deps.socketClient ??
    new WidgetSocketClient(apiBaseUrl, {
      onConnect: () => {
        void flushOutbox();
      },
      onReconnect: () => {
        void recoverGapsAndFlush();
      },
      onAuthError: (code: string) => {
        if (code === 'token_expired' && activeSettings) {
          sessionService.clearSessionToken();
          void init(activeSettings);
        }
      },
      onEvent: handleSocketEvent,
    });

  const showOfflineNotice = (err: unknown): boolean => {
    if (
      !(err instanceof WidgetApiError) ||
      (err.code !== 'workspace_suspended' && err.code !== 'quota_exceeded')
    )
      return false;
    socketClient.disconnect();
    clearProactiveTimers();
    setState({
      is_online: false,
      offline_reason: err.code,
      error_message: null,
      proactive_banner: null,
    });
    return true;
  };

  const sendViaTransport = async (
    content: string,
    attachmentIds: string[],
    clientMessageId: string,
    extra?: { topic?: string; custom_fields?: Record<string, unknown> },
  ): Promise<{
    message: WidgetMessageItem;
    ticket: { id: string; code: string; status: string };
  }> => {
    const payload = {
      content,
      attachment_ids: attachmentIds,
      client_message_id: clientMessageId,
      ...(extra?.topic ? { topic: extra.topic } : {}),
      ...(extra?.custom_fields && Object.keys(extra.custom_fields).length > 0
        ? { custom_fields: extra.custom_fields }
        : {}),
    };

    if (socketClient.connected) {
      try {
        const ack = (await socketClient.emitWithAck<{
          ok: boolean;
          data?: {
            message: WidgetMessageItem;
            ticket: { id: string; code: string; status: string };
          };
          error?: { code: string; message: string };
        }>('message.send', payload)) as
          | {
              ok: true;
              data: {
                message: WidgetMessageItem;
                ticket: { id: string; code: string; status: string };
              };
            }
          | { ok: false; error: { code: string; message: string } };

        if (
          ack &&
          !ack.ok &&
          (ack.error.code === 'workspace_suspended' || ack.error.code === 'quota_exceeded')
        ) {
          throw new WidgetApiError({
            ...ack.error,
            status: ack.error.code === 'quota_exceeded' ? 402 : 403,
          });
        }
        if (ack && ack.ok && ack.data) {
          return ack.data;
        }
      } catch (err) {
        if (err instanceof WidgetApiError) throw err;
        // Fall back cleanly to REST below
      }
    }

    return apiClient.sendMessage(payload);
  };

  const flushOutbox = async (): Promise<void> => {
    if (!state.ready || state.offline_reason) return;
    const queued = queueService.list();
    for (const item of queued) {
      try {
        const res = await sendViaTransport(
          item.content,
          item.attachment_ids,
          item.client_message_id,
        );
        queueService.remove(item.client_message_id);
        const wasNoTicket = !state.ticket_id;
        setState({
          ticket_id: res.ticket.id,
          ticket_code: res.ticket.code,
          ticket_status: res.ticket.status,
          messages: mergeMessages(state.messages, [res.message]),
          error_message: null,
        });
        emitter.emit('message_sent', res.message);
        if (wasNoTicket) {
          emitter.emit('ticket_created', res.ticket);
        }
      } catch (err) {
        showOfflineNotice(err);
        setState({
          messages: state.messages.map((m) =>
            m.client_message_id === item.client_message_id
              ? { ...m, delivery_status: 'failed' }
              : m,
          ),
        });
        break;
      }
    }
  };

  const init = async (settings: KConnectWidgetSettings): Promise<void> => {
    activeSettings = { ...activeSettings, ...settings };
    const locale = resolveWidgetLocale(activeSettings.locale);
    const dict = getWidgetDictionary(locale);
    setState({ locale });

    if (activeSettings.requires_consent && !state.consent_granted) {
      return;
    }

    const channelToken = activeSettings.channel_token?.trim();
    if (!channelToken) {
      return;
    }

    const visitorId = sessionService.getOrCreateVisitorId();
    try {
      const page =
        typeof window !== 'undefined' && typeof document !== 'undefined'
          ? {
              url: window.location.href,
              referrer: document.referrer || undefined,
              title: document.title || undefined,
            }
          : undefined;

      const session = await apiClient.createSession({
        channel_token: channelToken,
        visitor_id: visitorId,
        identity: activeSettings.identity,
        page,
        language: locale,
      });

      sessionService.saveSessionToken(session.session_token, session.expires_in);
      apiClient.setSessionToken(session.session_token);

      const theme: WidgetThemeSettings = {
        ...DEFAULT_THEME,
        ...session.channel.widget_settings,
        position: activeSettings.position ?? session.channel.widget_settings.position ?? 'right',
        greeting: session.channel.widget_settings.greeting || dict.defaultGreeting,
        offline_message:
          session.channel.widget_settings.offline_message || dict.defaultOfflineMessage,
      };

      let historyMessages: WidgetMessageItem[] = [];
      if (session.ticket) {
        try {
          const current = await apiClient.getCurrentTicket({ limit: 50 });
          historyMessages = current.messages;
        } catch {
          // Keep empty history if fetch fails
        }
      }

      // Rehydrate any unsent localStorage outbox messages into UI list
      const pendingOutbox: WidgetMessageItem[] = queueService.list().map((q) => ({
        id: `tmp_${q.client_message_id}`,
        client_message_id: q.client_message_id,
        sender_type: 'contact',
        type: 'text',
        content: q.content,
        attachment_ids: q.attachment_ids,
        delivery_status: 'sending',
        created_at: q.created_at,
      }));

      const isIdentifiedVisitor = Boolean(
        session.contact.is_identity_verified ||
        activeSettings?.identity?.external_id ||
        activeSettings?.identity?.email,
      );

      setState({
        ready: true,
        is_online: session.channel.is_online,
        offline_reason: session.channel.offline_reason ?? null,
        channel_name: session.channel.name,
        contact_name: session.contact.name,
        contact_email: session.contact.email,
        contact_verified: isIdentifiedVisitor,
        prechat_completed: Boolean(session.ticket || isIdentifiedVisitor),
        ticket_id: session.ticket?.id ?? null,
        ticket_code: session.ticket?.code ?? null,
        ticket_status: session.ticket?.status ?? null,
        unread_count: session.unread_count,
        theme,
        messages: mergeMessages(historyMessages, pendingOutbox),
        error_message: null,
      });

      if (!state.offline_reason) socketClient.connect(session.session_token);
      emitter.emit('ready', {
        ticket_id: state.ticket_id,
        is_online: state.is_online,
      });

      if (state.offline_reason) return;
      if (pendingOutbox.length > 0) {
        void flushOutbox();
      }
      scheduleProactiveEvaluation();
    } catch (err) {
      if (showOfflineNotice(err)) return;
      const message = err instanceof Error ? err.message : dict.errorGeneric;
      setState({ error_message: message });
      emitter.emit('error', err);
      reportWidgetError(activeSettings?.sentry_dsn, err);
    }
  };

  const sendMessage = async (content: string, attachmentIds: string[] = []): Promise<void> => {
    const trimmed = content.trim();
    if (!trimmed || state.offline_reason) return;

    const clientMessageId = generateUuidV4();
    const nowIso = new Date().toISOString();

    const optimistic: WidgetMessageItem = {
      id: `tmp_${clientMessageId}`,
      client_message_id: clientMessageId,
      sender_type: 'contact',
      type: 'text',
      content: trimmed,
      attachment_ids: attachmentIds,
      delivery_status: 'sending',
      created_at: nowIso,
    };

    queueService.enqueue({
      client_message_id: clientMessageId,
      content: trimmed,
      attachment_ids: attachmentIds,
      created_at: nowIso,
    });

    setState({
      messages: mergeMessages(state.messages, [optimistic]),
      prefill: '',
      kb_suggestions: [],
      error_message: null,
    });

    if (!state.ready) {
      return;
    }

    try {
      const firstMessageMeta = !state.ticket_id
        ? {
            topic: state.selected_topic ?? undefined,
            custom_fields:
              Object.keys(state.pending_custom_fields).length > 0
                ? state.pending_custom_fields
                : undefined,
          }
        : undefined;
      const res = await sendViaTransport(trimmed, attachmentIds, clientMessageId, firstMessageMeta);
      queueService.remove(clientMessageId);
      const wasNewTicket = !state.ticket_id || state.ticket_id !== res.ticket.id;

      setState({
        ticket_id: res.ticket.id,
        ticket_code: res.ticket.code,
        ticket_status: res.ticket.status,
        messages: mergeMessages(state.messages, [res.message]),
        pending_custom_fields: {},
        error_message: null,
      });
      emitter.emit('message_sent', res.message);
      if (wasNewTicket) {
        emitter.emit('ticket_created', res.ticket);
      }
    } catch (err) {
      if (showOfflineNotice(err)) {
        queueService.remove(clientMessageId);
        setState({
          prefill: trimmed,
          messages: state.messages.filter((m) => m.client_message_id !== clientMessageId),
        });
        return;
      }
      const dict = getWidgetDictionary(state.locale);
      setState({
        messages: state.messages.map((m) =>
          m.client_message_id === clientMessageId ? { ...m, delivery_status: 'failed' } : m,
        ),
        error_message: dict.errorGeneric,
      });
      emitter.emit('error', err);
      reportWidgetError(activeSettings?.sentry_dsn, err);
    }
  };

  const retryMessage = async (clientMessageId: string): Promise<void> => {
    setState({
      messages: state.messages.map((m) =>
        m.client_message_id === clientMessageId ? { ...m, delivery_status: 'sending' } : m,
      ),
      error_message: null,
    });
    await flushOutbox();
  };

  const submitOfflineMessage = async (payload: {
    name: string;
    email: string;
    message: string;
    website?: string;
  }): Promise<boolean> => {
    try {
      if (state.offline_reason) return false;
      const res = await apiClient.submitOfflineMessage(payload);
      setState({
        offline_submitted: true,
        error_message: null,
        ...(res.ticket
          ? {
              ticket_id: res.ticket.id,
              ticket_code: res.ticket.code,
              ticket_status: res.ticket.status,
            }
          : {}),
      });
      if (res.ticket) {
        emitter.emit('ticket_created', res.ticket);
      }
      return true;
    } catch (err) {
      if (showOfflineNotice(err)) return false;
      const dict = getWidgetDictionary(state.locale);
      setState({ error_message: dict.errorGeneric });
      emitter.emit('error', err);
      reportWidgetError(activeSettings?.sentry_dsn, err);
      return false;
    }
  };

  const submitPreChat = async (payload: {
    name?: string;
    email?: string;
    phone?: string;
    topic?: string;
    custom_fields?: Record<string, unknown>;
    website?: string;
  }): Promise<boolean> => {
    try {
      const contactPatch: {
        name?: string;
        email?: string;
        phone?: string;
        attributes?: Record<string, unknown>;
        website?: string;
      } = {};
      if (payload.name) contactPatch.name = payload.name;
      if (payload.email) contactPatch.email = payload.email;
      if (payload.phone) contactPatch.phone = payload.phone;
      if (payload.website) contactPatch.website = payload.website;

      if (Object.keys(contactPatch).length > 0) {
        await apiClient.patchContact(contactPatch);
      }

      setState({
        contact_name: payload.name ?? state.contact_name,
        contact_email: payload.email ?? state.contact_email,
        selected_topic: payload.topic ?? null,
        pending_custom_fields: payload.custom_fields ? { ...payload.custom_fields } : {},
        prechat_completed: true,
        error_message: null,
      });
      return true;
    } catch (err) {
      if (showOfflineNotice(err)) return false;
      const dict = getWidgetDictionary(state.locale);
      setState({ error_message: dict.errorGeneric });
      emitter.emit('error', err);
      reportWidgetError(activeSettings?.sentry_dsn, err);
      return false;
    }
  };

  const submitCsat = async (rating: number, comment?: string): Promise<boolean> => {
    if (!state.ticket_id || rating < 1 || rating > 5) return false;
    try {
      await apiClient.submitCsat({
        ticket_id: state.ticket_id,
        rating,
        ...(comment && comment.trim().length > 0 ? { comment: comment.trim() } : {}),
      });
      setState({ csat_submitted: true, error_message: null });
      return true;
    } catch (err) {
      if (showOfflineNotice(err)) return false;
      const dict = getWidgetDictionary(state.locale);
      setState({ error_message: dict.errorGeneric });
      emitter.emit('error', err);
      reportWidgetError(activeSettings?.sentry_dsn, err);
      return false;
    }
  };

  const uploadAttachment = async (file: File): Promise<{ id: string; original_name: string }> => {
    const uploaded = await apiClient.uploadFile(file);
    return { id: uploaded.id, original_name: uploaded.original_name };
  };

  const notifyTyping = (isTyping: boolean): void => {
    if (!socketClient.connected) return;
    const now = Date.now();
    if (isTyping) {
      if (now - lastTypingSentAt < 2000) return;
      lastTypingSentAt = now;
      socketClient.emit('typing.start', {});
    } else {
      socketClient.emit('typing.stop', {});
    }
  };

  const markLatestRead = async (): Promise<void> => {
    const agentMsgs = state.messages.filter(
      (m) => (m.sender_type === 'agent' || m.sender_type === 'bot') && !m.id.startsWith('tmp_'),
    );
    const latest = agentMsgs[agentMsgs.length - 1];
    if (!latest || state.unread_count === 0) return;

    try {
      const res = await apiClient.markRead(latest.id);
      setState({ unread_count: res.unread_count });
    } catch {
      // Non-fatal
    }
  };

  const dismissProactive = (): void => {
    const active = state.proactive_banner;
    if (!active) return;
    const history = loadProactiveHistory(proactiveStorageKey());
    const prev = history[active.trigger_id];
    history[active.trigger_id] = {
      count: prev?.count ?? 1,
      last_shown_at_ms: prev?.last_shown_at_ms ?? Date.now(),
      dismissed: true,
    };
    saveProactiveHistory(proactiveStorageKey(), history);
    setState({ proactive_banner: null });
  };

  const suggestKb = (query: string): void => {
    if (kbSuggestTimer) {
      clearTimeout(kbSuggestTimer);
      kbSuggestTimer = null;
    }
    const trimmed = query.trim();
    if (trimmed.length < 3 || !state.ready) {
      if (state.kb_suggestions.length > 0) {
        setState({ kb_suggestions: [] });
      }
      return;
    }
    const seq = ++kbSuggestSeq;
    kbSuggestTimer = setTimeout(() => {
      void apiClient
        .suggestKbArticles(trimmed, state.locale, 3, activeSettings?.channel_token)
        .then((items) => {
          if (seq === kbSuggestSeq) {
            setState({ kb_suggestions: items });
          }
        })
        .catch(() => {
          // Non-fatal suggestion lookup failure
        });
    }, 250);
  };

  const open = (): void => {
    if (!state.is_open) {
      clearProactiveTimers();
      setState({ is_open: true, proactive_banner: null });
      emitter.emit('open');
      void markLatestRead();
    }
  };

  const close = (): void => {
    if (state.is_open) {
      setState({ is_open: false });
      emitter.emit('close');
    }
  };

  const logout = (): void => {
    socketClient.disconnect();
    queueService.clear();
    sessionService.logoutAndRotateVisitor();
    apiClient.setSessionToken(null);
    if (activeSettings) {
      activeSettings = { ...activeSettings, identity: undefined };
    }
    setState({
      ready: false,
      is_open: false,
      ticket_id: null,
      ticket_code: null,
      ticket_status: null,
      unread_count: 0,
      messages: [],
      contact_name: null,
      contact_email: null,
      contact_verified: false,
      prechat_completed: false,
      selected_topic: null,
      pending_custom_fields: {},
      csat_submitted: false,
      proactive_banner: null,
      kb_suggestions: [],
      typing_actor_name: null,
      offline_submitted: false,
      offline_reason: null,
      error_message: null,
    });
  };

  const destroy = (): void => {
    clearProactiveTimers();
    if (typingClearTimer) clearTimeout(typingClearTimer);
    if (kbSuggestTimer) clearTimeout(kbSuggestTimer);
    socketClient.disconnect();
    emitter.clear();
    stateListeners.clear();
  };

  const dispatch = (command: string, ...args: unknown[]): unknown => {
    switch (command) {
      case 'init': {
        const cfg = (args[0] as KConnectWidgetSettings | undefined) ?? {};
        if (cfg.requires_consent) {
          setState({ consent_granted: false });
        }
        return init(cfg);
      }
      case 'consent': {
        const granted = Boolean(args[0]);
        setState({ consent_granted: granted });
        if (granted && activeSettings && !state.ready) {
          return init(activeSettings);
        }
        return undefined;
      }
      case 'identify': {
        const identity = args[0] as WidgetIdentityConfig | undefined;
        if (!identity) return undefined;
        activeSettings = { ...activeSettings, identity };
        if (activeSettings.channel_token) {
          return init(activeSettings);
        }
        return undefined;
      }
      case 'setAttributes': {
        const attrs = args[0] as Record<string, unknown> | undefined;
        if (attrs && state.ready) {
          return apiClient.patchContact({ attributes: attrs });
        }
        return undefined;
      }
      case 'open':
        open();
        return undefined;
      case 'close':
        close();
        return undefined;
      case 'toggle':
        if (state.is_open) close();
        else open();
        return undefined;
      case 'show':
        setState({ is_visible: true });
        return undefined;
      case 'hide':
        setState({ is_visible: false, is_open: false });
        return undefined;
      case 'sendMessage':
        if (typeof args[0] === 'string') {
          return sendMessage(args[0]);
        }
        return undefined;
      case 'setPrefill':
        if (typeof args[0] === 'string') {
          setState({ prefill: args[0] });
        }
        return undefined;
      case 'on':
        if (typeof args[0] === 'string' && typeof args[1] === 'function') {
          emitter.on(args[0] as WidgetEventName, args[1] as WidgetEventHandler);
        }
        return undefined;
      case 'off':
        if (typeof args[0] === 'string' && typeof args[1] === 'function') {
          emitter.off(args[0] as WidgetEventName, args[1] as WidgetEventHandler);
        }
        return undefined;
      case 'logout':
        logout();
        return undefined;
      case 'shutdown':
        logout();
        setState({ is_visible: false });
        destroy();
        return undefined;
      case 'getState':
        return {
          is_open: state.is_open,
          unread_count: state.unread_count,
          is_online: state.is_online,
          ticket_id: state.ticket_id,
          locale: state.locale,
        };
      default:
        return undefined;
    }
  };

  return {
    dispatch,
    getState: () => ({ ...state, messages: [...state.messages], theme: { ...state.theme } }),
    subscribe: (listener) => {
      stateListeners.add(listener);
      return () => stateListeners.delete(listener);
    },
    init,
    sendMessage,
    retryMessage,
    submitOfflineMessage,
    submitPreChat,
    submitCsat,
    dismissProactive,
    suggestKb,
    uploadAttachment,
    notifyTyping,
    markLatestRead,
    destroy,
  };
}
