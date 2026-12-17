import { getWidgetDictionary } from '../core/i18n.service';
import type { WidgetController } from '../core/widget.controller';
import type { WidgetPublicState } from '../widget-global.types';
import { appendSafeMessageContent } from './dom.util';
import { WIDGET_SHADOW_STYLES } from './styles.constants';

export class WidgetViewComponent {
  private readonly hostEl: HTMLDivElement;
  private readonly shadow: ShadowRoot;
  private readonly rootEl: HTMLDivElement;
  private readonly launcherBtn: HTMLButtonElement;
  private readonly proactiveEl: HTMLDivElement;
  private readonly proactiveMsgBtn: HTMLButtonElement;
  private readonly proactiveCloseBtn: HTMLButtonElement;
  private readonly badgeEl: HTMLSpanElement;
  private readonly panelEl: HTMLDivElement;
  private readonly titleEl: HTMLHeadingElement;
  private readonly closeBtn: HTMLButtonElement;
  private readonly statusDotEl: HTMLSpanElement;
  private readonly statusTextEl: HTMLSpanElement;
  private readonly errorEl: HTMLDivElement;
  private readonly bodyEl: HTMLDivElement;
  private readonly composerEl: HTMLDivElement;
  private readonly textareaEl: HTMLTextAreaElement;
  private readonly sendBtn: HTMLButtonElement;
  private readonly fileInputEl: HTMLInputElement;
  private readonly attachBtn: HTMLButtonElement;
  private readonly attachMetaEl: HTMLSpanElement;
  private readonly kbSuggestionsEl: HTMLDivElement;
  private readonly unsubscribe: () => void;

  private pendingAttachmentIds: string[] = [];
  private lastMessagesSignature = '';
  private lastViewMode: 'messages' | 'offline' | 'prechat' | null = null;
  private lastOfflineSubmitted = false;
  private lastOfflineReason: WidgetPublicState['offline_reason'];

  constructor(
    private readonly controller: WidgetController,
    mountTarget: HTMLElement = document.body,
  ) {
    const doc = mountTarget.ownerDocument;
    this.hostEl = doc.createElement('div');
    this.hostEl.id = 'kconnect-widget-host';
    this.shadow = this.hostEl.attachShadow({ mode: 'open' });

    const styleEl = doc.createElement('style');
    styleEl.textContent = WIDGET_SHADOW_STYLES;
    this.shadow.appendChild(styleEl);

    this.rootEl = doc.createElement('div');
    this.rootEl.className = 'kc-root';

    // Panel (role="dialog", focus-trapped, ESC closes)
    this.panelEl = doc.createElement('div');
    this.panelEl.className = 'kc-panel';
    this.panelEl.setAttribute('role', 'dialog');
    this.panelEl.setAttribute('aria-modal', 'true');
    this.panelEl.style.display = 'none';

    const header = doc.createElement('div');
    header.className = 'kc-header';
    const headerInfo = doc.createElement('div');
    this.titleEl = doc.createElement('h2');
    this.titleEl.className = 'kc-header-title';
    const statusRow = doc.createElement('div');
    statusRow.className = 'kc-status-row';
    this.statusDotEl = doc.createElement('span');
    this.statusDotEl.className = 'kc-status-dot';
    this.statusTextEl = doc.createElement('span');
    statusRow.append(this.statusDotEl, this.statusTextEl);
    headerInfo.append(this.titleEl, statusRow);

    this.closeBtn = doc.createElement('button');
    this.closeBtn.type = 'button';
    this.closeBtn.className = 'kc-icon-btn';
    this.closeBtn.textContent = '✕';
    this.closeBtn.addEventListener('click', () => this.controller.dispatch('close'));
    header.append(headerInfo, this.closeBtn);

    this.errorEl = doc.createElement('div');
    this.errorEl.className = 'kc-error';
    this.errorEl.setAttribute('role', 'alert');
    this.errorEl.style.display = 'none';

    this.bodyEl = doc.createElement('div');
    this.bodyEl.className = 'kc-body';
    this.bodyEl.setAttribute('aria-live', 'polite');

    // Composer
    this.composerEl = doc.createElement('div');
    this.composerEl.className = 'kc-composer';

    const composerRow = doc.createElement('div');
    composerRow.className = 'kc-composer-row';

    this.fileInputEl = doc.createElement('input');
    this.fileInputEl.type = 'file';
    this.fileInputEl.style.display = 'none';
    this.fileInputEl.setAttribute('aria-hidden', 'true');
    this.fileInputEl.tabIndex = -1;
    this.fileInputEl.addEventListener('change', () => {
      const file = this.fileInputEl.files?.[0];
      if (file) {
        void this.handleFileUpload(file);
        this.fileInputEl.value = '';
      }
    });

    this.attachBtn = doc.createElement('button');
    this.attachBtn.type = 'button';
    this.attachBtn.className = 'kc-icon-btn';
    this.attachBtn.textContent = '📎';
    this.attachBtn.addEventListener('click', () => this.fileInputEl.click());

    this.textareaEl = doc.createElement('textarea');
    this.textareaEl.className = 'kc-textarea';
    this.textareaEl.rows = 1;
    this.textareaEl.addEventListener('keydown', (e: KeyboardEvent) => {
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        void this.handleSend();
      }
    });
    this.textareaEl.addEventListener('input', () => {
      this.controller.notifyTyping(this.textareaEl.value.trim().length > 0);
      this.controller.suggestKb(this.textareaEl.value);
    });
    this.textareaEl.addEventListener('paste', (e: ClipboardEvent) => {
      const items = e.clipboardData?.items;
      if (!items) return;
      for (let i = 0; i < items.length; i++) {
        const item = items[i];
        if (item?.kind === 'file') {
          const pasted = item.getAsFile();
          if (pasted) {
            void this.handleFileUpload(pasted);
          }
        }
      }
    });

    this.sendBtn = doc.createElement('button');
    this.sendBtn.type = 'button';
    this.sendBtn.className = 'kc-btn';
    this.sendBtn.addEventListener('click', () => void this.handleSend());

    this.attachMetaEl = doc.createElement('span');
    this.attachMetaEl.className = 'kc-meta';
    this.attachMetaEl.style.display = 'none';

    this.kbSuggestionsEl = doc.createElement('div');
    this.kbSuggestionsEl.className = 'kc-kb-suggestions';
    this.kbSuggestionsEl.setAttribute('aria-label', 'Suggested help articles');

    composerRow.append(this.fileInputEl, this.attachBtn, this.textareaEl, this.sendBtn);
    this.composerEl.append(this.kbSuggestionsEl, this.attachMetaEl, composerRow);
    this.panelEl.append(header, this.errorEl, this.bodyEl, this.composerEl);

    // Keyboard: ESC closes dialog + simple focus trap inside panel
    this.panelEl.addEventListener('keydown', (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        this.controller.dispatch('close');
        this.launcherBtn.focus();
        return;
      }
      if (e.key === 'Tab') {
        const focusables = Array.from(
          this.panelEl.querySelectorAll<HTMLElement>(
            'button:not([disabled]), textarea:not([disabled]), input:not([type="hidden"]):not([disabled]), a[href]',
          ),
        ).filter((el) => el.offsetParent !== null);
        if (focusables.length === 0) return;
        const first = focusables[0]!;
        const last = focusables[focusables.length - 1]!;
        const active = this.shadow.activeElement as HTMLElement | null;
        if (e.shiftKey && active === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && active === last) {
          e.preventDefault();
          first.focus();
        }
      }
    });

    // Proactive greeting bubble (S4.4 / FR-AUT-005)
    this.proactiveEl = doc.createElement('div');
    this.proactiveEl.className = 'kc-proactive';
    this.proactiveEl.setAttribute('role', 'status');
    this.proactiveEl.setAttribute('aria-live', 'polite');
    this.proactiveEl.style.display = 'none';

    this.proactiveMsgBtn = doc.createElement('button');
    this.proactiveMsgBtn.type = 'button';
    this.proactiveMsgBtn.className = 'kc-proactive-msg';
    this.proactiveMsgBtn.addEventListener('click', () => {
      this.controller.dispatch('open');
      this.textareaEl.focus();
    });

    this.proactiveCloseBtn = doc.createElement('button');
    this.proactiveCloseBtn.type = 'button';
    this.proactiveCloseBtn.className = 'kc-proactive-close';
    this.proactiveCloseBtn.setAttribute('aria-label', 'Dismiss greeting');
    this.proactiveCloseBtn.textContent = '×';
    this.proactiveCloseBtn.addEventListener('click', () => {
      this.controller.dismissProactive();
    });
    this.proactiveEl.append(this.proactiveMsgBtn, this.proactiveCloseBtn);

    // Launcher button
    this.launcherBtn = doc.createElement('button');
    this.launcherBtn.type = 'button';
    this.launcherBtn.className = 'kc-launcher';
    this.launcherBtn.addEventListener('click', () => {
      this.controller.dispatch('toggle');
      if (this.controller.getState().is_open) {
        this.textareaEl.focus();
      }
    });

    this.badgeEl = doc.createElement('span');
    this.badgeEl.className = 'kc-badge';
    this.badgeEl.style.display = 'none';

    this.rootEl.append(this.panelEl, this.proactiveEl, this.launcherBtn);
    this.shadow.appendChild(this.rootEl);
    mountTarget.appendChild(this.hostEl);

    this.unsubscribe = this.controller.subscribe((next) => this.render(next));
    this.render(this.controller.getState());
  }

  getShadowRoot(): ShadowRoot {
    return this.shadow;
  }

  destroy(): void {
    this.unsubscribe();
    this.hostEl.remove();
  }

  private async handleSend(): Promise<void> {
    const text = this.textareaEl.value.trim();
    if (!text) return;
    const attachments = [...this.pendingAttachmentIds];
    this.textareaEl.value = '';
    this.pendingAttachmentIds = [];
    this.renderAttachmentChip();
    this.controller.notifyTyping(false);
    await this.controller.sendMessage(text, attachments);
  }

  private async handleFileUpload(file: File): Promise<void> {
    if (this.pendingAttachmentIds.length >= 5) return;
    try {
      const uploaded = await this.controller.uploadAttachment(file);
      this.pendingAttachmentIds.push(uploaded.id);
      this.renderAttachmentChip();
    } catch {
      // Errors surfaced by controller/API
    }
  }

  private renderAttachmentChip(): void {
    const dict = getWidgetDictionary(this.controller.getState().locale);
    if (this.pendingAttachmentIds.length > 0) {
      this.attachMetaEl.style.display = 'block';
      this.attachMetaEl.textContent = `${this.pendingAttachmentIds.length} ${dict.attachmentCountLabel}`;
    } else {
      this.attachMetaEl.style.display = 'none';
      this.attachMetaEl.textContent = '';
    }
  }

  private render(state: WidgetPublicState): void {
    const dict = getWidgetDictionary(state.locale);

    // Apply CSS variables from channel theme
    this.hostEl.style.setProperty('--kc-primary', state.theme.primary_color || '#2563EB');

    this.rootEl.classList.toggle('kc-pos-left', state.theme.position === 'left');
    this.rootEl.classList.toggle('kc-hidden', !state.is_visible);

    // Proactive greeting bubble visibility
    if (state.proactive_banner && !state.is_open && state.is_visible) {
      this.proactiveEl.style.display = 'flex';
      this.proactiveMsgBtn.textContent = state.proactive_banner.message;
    } else {
      this.proactiveEl.style.display = 'none';
      this.proactiveMsgBtn.textContent = '';
    }

    // Launcher text & unread badge
    this.launcherBtn.textContent = state.theme.launcher_label || 'Chat';
    this.launcherBtn.setAttribute(
      'aria-label',
      state.is_open ? dict.launcherAriaClose : dict.launcherAriaOpen,
    );
    this.launcherBtn.setAttribute('aria-expanded', String(state.is_open));
    if (state.unread_count > 0 && !state.is_open) {
      this.badgeEl.style.display = 'inline-flex';
      this.badgeEl.textContent = state.unread_count > 99 ? '99+' : String(state.unread_count);
      this.launcherBtn.appendChild(this.badgeEl);
    } else {
      this.badgeEl.style.display = 'none';
    }

    // Panel visibility & header
    this.panelEl.style.display = state.is_open ? 'flex' : 'none';
    this.panelEl.setAttribute('aria-label', state.channel_name);
    this.titleEl.textContent = state.channel_name;
    this.statusDotEl.classList.toggle('kc-offline', !state.is_online);
    this.statusTextEl.textContent = state.is_online ? dict.onlineStatus : dict.offlineStatus;

    // Error banner
    if (state.error_message) {
      this.errorEl.style.display = 'block';
      this.errorEl.textContent = state.error_message;
    } else {
      this.errorEl.style.display = 'none';
      this.errorEl.textContent = '';
    }

    // Composer labels & prefill
    this.closeBtn.setAttribute('aria-label', dict.closeLabel);
    this.textareaEl.placeholder = dict.composerPlaceholder;
    this.textareaEl.setAttribute('aria-label', dict.messageLabel);
    this.sendBtn.textContent = dict.sendLabel;
    this.attachBtn.setAttribute('aria-label', dict.attachLabel);
    if (state.prefill && this.textareaEl.value.length === 0) {
      this.textareaEl.value = state.prefill;
    }

    // Switch between offline form, pre-chat form (FR-CLS-003), and live chat
    const showOfflineForm =
      Boolean(state.offline_reason) || (!state.is_online && state.messages.length === 0);
    const preChatConfig = state.theme.pre_chat_form;
    const showPreChatForm =
      !showOfflineForm &&
      state.ready &&
      !state.ticket_id &&
      state.messages.length === 0 &&
      Boolean(preChatConfig?.is_enabled) &&
      (preChatConfig?.fields?.length ?? 0) > 0 &&
      !state.contact_verified &&
      !state.prechat_completed;

    this.composerEl.style.display = showOfflineForm || showPreChatForm ? 'none' : 'flex';

    // KB article suggestions above composer (S4.5 / T4.5.3)
    if (state.kb_suggestions.length > 0 && !showOfflineForm && !showPreChatForm) {
      const doc = this.kbSuggestionsEl.ownerDocument;
      this.kbSuggestionsEl.style.display = 'flex';
      this.kbSuggestionsEl.textContent = '';
      for (const item of state.kb_suggestions) {
        const link = doc.createElement('a');
        link.href = item.url;
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
        link.textContent = `📖 ${item.title}`;
        this.kbSuggestionsEl.appendChild(link);
      }
    } else {
      this.kbSuggestionsEl.style.display = 'none';
      this.kbSuggestionsEl.textContent = '';
    }

    if (showOfflineForm) {
      if (
        this.lastViewMode !== 'offline' ||
        this.lastOfflineReason !== state.offline_reason ||
        this.lastOfflineSubmitted !== state.offline_submitted
      ) {
        this.lastViewMode = 'offline';
        this.lastOfflineSubmitted = state.offline_submitted;
        this.lastOfflineReason = state.offline_reason;
        this.renderOfflineForm(state);
      }
      return;
    }

    if (showPreChatForm) {
      if (this.lastViewMode !== 'prechat') {
        this.lastViewMode = 'prechat';
        this.renderPreChatForm(state);
      }
      return;
    }

    const modeChanged = this.lastViewMode !== 'messages';
    this.lastViewMode = 'messages';
    const signature =
      state.messages.map((m) => `${m.id}:${m.delivery_status}`).join('|') +
      `#${state.typing_actor_name ?? ''}#${state.ticket_status ?? ''}#${state.csat_submitted}#${state.locale}`;

    if (modeChanged || signature !== this.lastMessagesSignature) {
      this.lastMessagesSignature = signature;
      this.renderMessages(state);
    }
  }

  private renderMessages(state: WidgetPublicState): void {
    const doc = this.bodyEl.ownerDocument;
    const dict = getWidgetDictionary(state.locale);
    this.bodyEl.textContent = '';

    const greeting = doc.createElement('div');
    greeting.className = 'kc-greeting';
    greeting.textContent = state.theme.greeting || dict.defaultGreeting;
    this.bodyEl.appendChild(greeting);

    for (const msg of state.messages) {
      const row = doc.createElement('div');
      const isMine = msg.sender_type === 'contact';
      const isBot = msg.sender_type === 'bot';
      row.className = `kc-msg-row ${isMine ? 'kc-mine' : 'kc-theirs'}`;

      if (isBot) {
        const aiLabel = doc.createElement('div');
        aiLabel.className = 'kc-meta kc-ai-label';
        aiLabel.setAttribute('data-testid', 'kc-ai-label');
        aiLabel.textContent = state.locale === 'vi' ? 'Trợ lý AI' : 'AI assistant';
        row.appendChild(aiLabel);
      }

      const bubble = doc.createElement('div');
      bubble.className = 'kc-bubble';
      appendSafeMessageContent(bubble, msg.content);
      row.appendChild(bubble);

      if (isMine) {
        const meta = doc.createElement('div');
        meta.className = 'kc-meta';
        const statusText =
          msg.delivery_status === 'sending'
            ? dict.sendingStatus
            : msg.delivery_status === 'sent'
              ? dict.sentStatus
              : msg.delivery_status === 'delivered'
                ? dict.deliveredStatus
                : msg.delivery_status === 'read'
                  ? dict.readStatus
                  : dict.failedStatus;
        meta.appendChild(doc.createTextNode(statusText));

        if (msg.delivery_status === 'failed' && msg.client_message_id) {
          const retry = doc.createElement('button');
          retry.type = 'button';
          retry.className = 'kc-retry';
          retry.textContent = dict.retryLabel;
          const cid = msg.client_message_id;
          retry.addEventListener('click', () => void this.controller.retryMessage(cid));
          meta.appendChild(retry);
        }
        row.appendChild(meta);
      }

      this.bodyEl.appendChild(row);
    }

    if (state.typing_actor_name) {
      const typing = doc.createElement('div');
      typing.className = 'kc-typing';
      typing.textContent = `${state.typing_actor_name} ${dict.typingSuffix}`;
      this.bodyEl.appendChild(typing);
    }

    if (state.ticket_status === 'resolved') {
      const resolvedNote = doc.createElement('div');
      resolvedNote.className = 'kc-greeting';
      resolvedNote.textContent = dict.ticketResolvedNote;
      this.bodyEl.appendChild(resolvedNote);

      if (state.ticket_id) {
        this.bodyEl.appendChild(this.buildCsatCard(doc, state));
      }
    }

    this.bodyEl.scrollTop = this.bodyEl.scrollHeight;
  }

  private buildCsatCard(doc: Document, state: WidgetPublicState): HTMLElement {
    const dict = getWidgetDictionary(state.locale);
    const card = doc.createElement('div');
    card.className = 'kc-greeting';
    card.setAttribute('data-testid', 'kc-csat-card');

    if (state.csat_submitted) {
      card.textContent = dict.csatThanksNote;
      return card;
    }

    const title = doc.createElement('div');
    title.textContent = dict.csatPromptTitle;
    card.appendChild(title);

    let selectedRating = 0;
    const starsRow = doc.createElement('div');
    starsRow.setAttribute('role', 'group');
    starsRow.setAttribute('aria-label', dict.csatPromptTitle);
    starsRow.style.display = 'flex';
    starsRow.style.gap = '6px';
    starsRow.style.margin = '8px 0';

    const starButtons: HTMLButtonElement[] = [];
    for (let star = 1; star <= 5; star += 1) {
      const btn = doc.createElement('button');
      btn.type = 'button';
      btn.className = 'kc-icon-btn';
      btn.setAttribute('aria-label', `${star} / 5`);
      btn.setAttribute('aria-pressed', 'false');
      btn.setAttribute('data-rating', String(star));
      btn.textContent = '☆';
      btn.addEventListener('click', () => {
        selectedRating = star;
        starButtons.forEach((b, idx) => {
          const active = idx + 1 <= selectedRating;
          b.textContent = active ? '★' : '☆';
          b.setAttribute('aria-pressed', String(idx + 1 === selectedRating));
        });
        submitBtn.disabled = false;
      });
      starButtons.push(btn);
      starsRow.appendChild(btn);
    }

    const commentInput = doc.createElement('textarea');
    commentInput.className = 'kc-textarea';
    commentInput.rows = 2;
    commentInput.placeholder = dict.csatCommentPlaceholder;
    commentInput.style.width = '100%';
    commentInput.style.marginBottom = '8px';

    const submitBtn = doc.createElement('button');
    submitBtn.type = 'button';
    submitBtn.className = 'kc-btn';
    submitBtn.textContent = dict.csatSubmitLabel;
    submitBtn.disabled = true;
    submitBtn.addEventListener('click', () => {
      if (selectedRating < 1) return;
      submitBtn.disabled = true;
      void this.controller.submitCsat(selectedRating, commentInput.value);
    });

    card.append(starsRow, commentInput, submitBtn);
    return card;
  }

  private renderOfflineForm(state: WidgetPublicState): void {
    const doc = this.bodyEl.ownerDocument;
    const dict = getWidgetDictionary(state.locale);
    this.bodyEl.textContent = '';

    const notice = doc.createElement('div');
    notice.className = 'kc-greeting';
    notice.textContent = state.offline_reason
      ? dict.unavailable
      : state.theme.offline_message || dict.defaultOfflineMessage;
    this.bodyEl.appendChild(notice);

    if (state.offline_reason === 'workspace_suspended') return;
    if (state.offline_submitted) {
      const done = doc.createElement('div');
      done.className = 'kc-greeting';
      done.textContent = dict.offlineSubmittedNote;
      this.bodyEl.appendChild(done);
      return;
    }

    const form = doc.createElement('form');
    form.className = 'kc-offline-form';

    const nameInput = doc.createElement('input');
    nameInput.className = 'kc-input';
    nameInput.required = true;
    nameInput.value = state.contact_name ?? '';
    const nameLabel = doc.createElement('label');
    nameLabel.className = 'kc-label';
    nameLabel.textContent = dict.nameLabel;
    nameLabel.appendChild(nameInput);

    const emailInput = doc.createElement('input');
    emailInput.className = 'kc-input';
    emailInput.type = 'email';
    emailInput.required = true;
    emailInput.value = state.contact_email ?? '';
    const emailLabel = doc.createElement('label');
    emailLabel.className = 'kc-label';
    emailLabel.textContent = dict.emailLabel;
    emailLabel.appendChild(emailInput);

    const msgInput = doc.createElement('textarea');
    msgInput.className = 'kc-textarea';
    msgInput.rows = 4;
    msgInput.required = true;
    const msgLabel = doc.createElement('label');
    msgLabel.className = 'kc-label';
    msgLabel.textContent = dict.messageLabel;
    msgLabel.appendChild(msgInput);

    // Hidden honeypot input
    const honeypot = doc.createElement('input');
    honeypot.className = 'kc-honeypot';
    honeypot.tabIndex = -1;
    honeypot.autocomplete = 'off';
    honeypot.setAttribute('aria-hidden', 'true');

    const submit = doc.createElement('button');
    submit.type = 'submit';
    submit.className = 'kc-btn';
    submit.textContent = dict.submitOfflineLabel;
    if (state.offline_reason) {
      for (const control of [nameInput, emailInput, msgInput, submit]) control.disabled = true;
    }

    form.addEventListener('submit', (e) => {
      e.preventDefault();
      if (state.offline_reason) return;
      submit.disabled = true;
      void this.controller
        .submitOfflineMessage({
          name: nameInput.value.trim(),
          email: emailInput.value.trim(),
          message: msgInput.value.trim(),
          ...(honeypot.value ? { website: honeypot.value } : {}),
        })
        .finally(() => {
          submit.disabled = false;
        });
    });

    form.append(nameLabel, emailLabel, msgLabel, honeypot, submit);
    this.bodyEl.appendChild(form);
  }

  private renderPreChatForm(state: WidgetPublicState): void {
    const doc = this.bodyEl.ownerDocument;
    const dict = getWidgetDictionary(state.locale);
    const fields = state.theme.pre_chat_form?.fields ?? [];
    this.bodyEl.textContent = '';

    const notice = doc.createElement('div');
    notice.className = 'kc-greeting';
    notice.textContent = state.theme.greeting || dict.preChatTitle;
    this.bodyEl.appendChild(notice);

    const form = doc.createElement('form');
    form.className = 'kc-offline-form';
    form.setAttribute('data-testid', 'kc-prechat-form');

    const controls = new Map<string, HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>();

    for (const field of fields) {
      const label = doc.createElement('label');
      label.className = 'kc-label';
      label.textContent = field.required ? `${field.label} *` : field.label;

      let control: HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;
      if (field.type === 'select') {
        const select = doc.createElement('select');
        select.className = 'kc-input';
        select.name = field.key;
        select.required = field.required;
        const placeholderOpt = doc.createElement('option');
        placeholderOpt.value = '';
        placeholderOpt.textContent = dict.preChatSelectPlaceholder;
        select.appendChild(placeholderOpt);
        for (const opt of field.options ?? []) {
          const optionEl = doc.createElement('option');
          optionEl.value = opt;
          optionEl.textContent = opt;
          select.appendChild(optionEl);
        }
        control = select;
      } else if (field.type === 'textarea') {
        const ta = doc.createElement('textarea');
        ta.className = 'kc-textarea';
        ta.name = field.key;
        ta.rows = 3;
        ta.required = field.required;
        control = ta;
      } else {
        const input = doc.createElement('input');
        input.className = 'kc-input';
        input.name = field.key;
        input.type = field.type === 'email' ? 'email' : 'text';
        input.required = field.required;
        if (field.key === 'name' && state.contact_name) {
          input.value = state.contact_name;
        } else if (field.key === 'email' && state.contact_email) {
          input.value = state.contact_email;
        }
        control = input;
      }

      controls.set(field.key, control);
      label.appendChild(control);
      form.appendChild(label);
    }

    // Hidden honeypot input for abuse control (FR-CLS-003)
    const honeypot = doc.createElement('input');
    honeypot.className = 'kc-honeypot';
    honeypot.tabIndex = -1;
    honeypot.autocomplete = 'off';
    honeypot.setAttribute('aria-hidden', 'true');

    const submit = doc.createElement('button');
    submit.type = 'submit';
    submit.className = 'kc-btn';
    submit.textContent = dict.preChatStartLabel;

    form.addEventListener('submit', (e) => {
      e.preventDefault();
      submit.disabled = true;

      let name: string | undefined;
      let email: string | undefined;
      let phone: string | undefined;
      let topic: string | undefined;
      const customFields: Record<string, unknown> = {};

      for (const [key, ctrl] of controls.entries()) {
        const val = ctrl.value.trim();
        if (!val) continue;
        if (key === 'name') name = val;
        else if (key === 'email') email = val;
        else if (key === 'phone') phone = val;
        else if (key === 'topic') topic = val;
        else customFields[key] = val;
      }

      void this.controller
        .submitPreChat({
          name,
          email,
          phone,
          topic,
          ...(Object.keys(customFields).length > 0 ? { custom_fields: customFields } : {}),
          ...(honeypot.value ? { website: honeypot.value } : {}),
        })
        .finally(() => {
          submit.disabled = false;
        });
    });

    form.append(honeypot, submit);
    this.bodyEl.appendChild(form);
  }
}
