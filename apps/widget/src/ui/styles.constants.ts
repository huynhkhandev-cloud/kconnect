export const WIDGET_SHADOW_STYLES = `
:host {
  --kc-primary: #2563EB;
  --kc-primary-contrast: #FFFFFF;
  --kc-bg: #FFFFFF;
  --kc-surface: #F8FAFC;
  --kc-border: #E2E8F0;
  --kc-text: #0F172A;
  --kc-muted: #64748B;
  --kc-radius: 16px;
  --kc-shadow: 0 12px 32px rgba(15, 23, 42, 0.16);
  all: initial;
  font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
  font-size: 14px;
  line-height: 1.5;
  color: var(--kc-text);
}

*, *::before, *::after {
  box-sizing: border-box;
}

.kc-root {
  position: fixed;
  bottom: 20px;
  right: 20px;
  z-index: 2147483000;
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 12px;
}

.kc-root.kc-pos-left {
  right: auto;
  left: 20px;
  align-items: flex-start;
}

.kc-root.kc-hidden {
  display: none;
}

.kc-launcher {
  position: relative;
  display: inline-flex;
  align-items: center;
  gap: 8px;
  height: 52px;
  padding: 0 18px;
  border-radius: 9999px;
  border: none;
  background: var(--kc-primary);
  color: var(--kc-primary-contrast);
  font-size: 14px;
  font-weight: 600;
  cursor: pointer;
  box-shadow: var(--kc-shadow);
  transition: transform 0.15s ease, opacity 0.15s ease;
}

.kc-launcher:hover {
  opacity: 0.94;
}

.kc-launcher:focus-visible,
.kc-btn:focus-visible,
.kc-icon-btn:focus-visible,
.kc-input:focus-visible,
.kc-textarea:focus-visible {
  outline: 2px solid var(--kc-primary);
  outline-offset: 2px;
}

.kc-badge {
  position: absolute;
  top: -4px;
  right: -4px;
  min-width: 20px;
  height: 20px;
  padding: 0 6px;
  border-radius: 9999px;
  background: #DC2626;
  color: #FFFFFF;
  font-size: 11px;
  font-weight: 700;
  display: inline-flex;
  align-items: center;
  justify-content: center;
}

.kc-panel {
  width: 380px;
  height: 600px;
  max-height: calc(100vh - 96px);
  background: var(--kc-bg);
  border: 1px solid var(--kc-border);
  border-radius: var(--kc-radius);
  box-shadow: var(--kc-shadow);
  display: flex;
  flex-direction: column;
  overflow: hidden;
}

.kc-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 14px 16px;
  background: var(--kc-primary);
  color: var(--kc-primary-contrast);
}

.kc-header-title {
  font-size: 15px;
  font-weight: 700;
  margin: 0;
}

.kc-status-row {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
  opacity: 0.92;
}

.kc-status-dot {
  width: 8px;
  height: 8px;
  border-radius: 9999px;
  background: #22C55E;
}

.kc-status-dot.kc-offline {
  background: #CBD5E1;
}

.kc-icon-btn {
  background: transparent;
  border: none;
  color: inherit;
  cursor: pointer;
  padding: 6px;
  border-radius: 8px;
  font-size: 16px;
  line-height: 1;
}

.kc-error {
  padding: 8px 14px;
  background: #FEF2F2;
  color: #B91C1C;
  font-size: 12px;
  border-bottom: 1px solid #FECACA;
}

.kc-body {
  flex: 1;
  overflow-y: auto;
  padding: 14px;
  background: var(--kc-surface);
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.kc-greeting {
  background: var(--kc-bg);
  border: 1px solid var(--kc-border);
  border-radius: 12px;
  padding: 12px;
  font-size: 13px;
  color: var(--kc-text);
}

.kc-msg-row {
  display: flex;
  flex-direction: column;
  max-width: 84%;
}

.kc-msg-row.kc-mine {
  align-self: flex-end;
  align-items: flex-end;
}

.kc-msg-row.kc-theirs {
  align-self: flex-start;
  align-items: flex-start;
}

.kc-bubble {
  padding: 9px 12px;
  border-radius: 12px;
  word-break: break-word;
  white-space: pre-wrap;
  font-size: 13.5px;
}

.kc-mine .kc-bubble {
  background: var(--kc-primary);
  color: var(--kc-primary-contrast);
  border-bottom-right-radius: 4px;
}

.kc-theirs .kc-bubble {
  background: var(--kc-bg);
  color: var(--kc-text);
  border: 1px solid var(--kc-border);
  border-bottom-left-radius: 4px;
}

.kc-bubble a {
  color: inherit;
  text-decoration: underline;
}

.kc-meta {
  margin-top: 3px;
  font-size: 11px;
  color: var(--kc-muted);
  display: flex;
  align-items: center;
  gap: 6px;
}

.kc-retry {
  border: none;
  background: transparent;
  color: #DC2626;
  font-weight: 600;
  cursor: pointer;
  padding: 0;
  font-size: 11px;
  text-decoration: underline;
}

.kc-typing {
  font-size: 12px;
  color: var(--kc-muted);
  font-style: italic;
}

.kc-composer {
  border-top: 1px solid var(--kc-border);
  background: var(--kc-bg);
  padding: 10px 12px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.kc-composer-row {
  display: flex;
  align-items: flex-end;
  gap: 8px;
}

.kc-textarea {
  flex: 1;
  resize: none;
  border: 1px solid var(--kc-border);
  border-radius: 10px;
  padding: 8px 10px;
  font-family: inherit;
  font-size: 13.5px;
  min-height: 38px;
  max-height: 110px;
  color: var(--kc-text);
  background: var(--kc-bg);
}

.kc-btn {
  border: none;
  border-radius: 10px;
  background: var(--kc-primary);
  color: var(--kc-primary-contrast);
  padding: 8px 14px;
  font-weight: 600;
  font-size: 13px;
  cursor: pointer;
}

.kc-btn:disabled {
  opacity: 0.55;
  cursor: not-allowed;
}

.kc-offline-form {
  display: flex;
  flex-direction: column;
  gap: 10px;
  background: var(--kc-bg);
  border: 1px solid var(--kc-border);
  border-radius: 12px;
  padding: 14px;
}

.kc-label {
  display: flex;
  flex-direction: column;
  gap: 4px;
  font-size: 12px;
  font-weight: 600;
  color: var(--kc-text);
}

.kc-input {
  border: 1px solid var(--kc-border);
  border-radius: 8px;
  padding: 8px 10px;
  font-family: inherit;
  font-size: 13px;
  color: var(--kc-text);
  background: var(--kc-bg);
}

.kc-honeypot {
  position: absolute;
  left: -9999px;
  opacity: 0;
  pointer-events: none;
}

.kc-proactive {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  max-width: 280px;
  padding: 10px 12px;
  margin-bottom: 10px;
  border-radius: 12px;
  background: var(--kc-bg);
  color: var(--kc-text);
  border: 1px solid var(--kc-border);
  box-shadow: 0 8px 24px rgba(15, 23, 42, 0.14);
}

.kc-proactive-msg {
  border: none;
  background: transparent;
  color: inherit;
  text-align: left;
  font: inherit;
  font-size: 13px;
  line-height: 1.4;
  cursor: pointer;
  padding: 0;
}

.kc-proactive-close {
  border: none;
  background: transparent;
  color: var(--kc-muted);
  font-size: 16px;
  line-height: 1;
  cursor: pointer;
  padding: 0 2px;
}

.kc-kb-suggestions {
  display: none;
  flex-direction: column;
  gap: 4px;
  padding: 6px 8px;
  border-radius: 8px;
  background: var(--kc-surface);
  border: 1px solid var(--kc-border);
  font-size: 12px;
}

.kc-kb-suggestions a {
  color: var(--kc-primary);
  text-decoration: none;
  font-weight: 500;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.kc-kb-suggestions a:hover {
  text-decoration: underline;
}

@media (max-width: 480px) {
  .kc-root {
    bottom: 12px;
    right: 12px;
  }
  .kc-panel {
    position: fixed;
    inset: 0;
    width: 100vw;
    height: 100vh;
    max-height: 100vh;
    border-radius: 0;
  }
}

@media (prefers-reduced-motion: reduce) {
  .kc-launcher {
    transition: none;
  }
}
`;
