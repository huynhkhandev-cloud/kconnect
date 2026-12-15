export interface ProactiveTriggerRuleConfig {
  id: string;
  name: string;
  is_active: boolean;
  message: string;
  url_contains?: string;
  delay_seconds: number;
  returning_visitor_only: boolean;
  max_impressions_per_visitor: number;
  cooldown_minutes: number;
}

export interface ProactiveImpressionRecord {
  count: number;
  last_shown_at_ms: number;
  dismissed?: boolean;
}

export type ProactiveHistoryMap = Record<string, ProactiveImpressionRecord>;

export interface ProactiveEvaluationInput {
  rules: readonly ProactiveTriggerRuleConfig[];
  pageUrl: string;
  elapsedSeconds: number;
  isReturningVisitor: boolean;
  consentGranted: boolean;
  isOpen: boolean;
  hasActiveTicket: boolean;
  isOnline: boolean;
  history: ProactiveHistoryMap;
  nowMs?: number;
}

/**
 * Pure client-side proactive trigger evaluator (S4.4 / FR-AUT-005).
 * Respects consent, URL substring, delay, returning visitor flag, dismissal memory,
 * per-visitor impression cap, and cooldown window.
 */
export function selectEligibleProactiveTrigger(
  input: ProactiveEvaluationInput,
): ProactiveTriggerRuleConfig | null {
  if (!input.consentGranted || input.isOpen || input.hasActiveTicket || !input.isOnline) {
    return null;
  }

  const nowMs = input.nowMs ?? Date.now();
  const pageLower = input.pageUrl.toLowerCase();

  for (const rule of input.rules) {
    if (!rule.is_active) continue;
    if (input.elapsedSeconds < rule.delay_seconds) continue;
    if (rule.returning_visitor_only && !input.isReturningVisitor) continue;
    if (rule.url_contains && !pageLower.includes(rule.url_contains.toLowerCase())) {
      continue;
    }

    const record = input.history[rule.id];
    if (record?.dismissed) continue;
    if (record) {
      if (record.count >= rule.max_impressions_per_visitor) continue;
      const cooldownMs = rule.cooldown_minutes * 60_000;
      if (nowMs - record.last_shown_at_ms < cooldownMs) continue;
    }

    return rule;
  }

  return null;
}

export function loadProactiveHistory(storageKey: string): ProactiveHistoryMap {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(storageKey);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    return typeof parsed === 'object' && parsed !== null ? (parsed as ProactiveHistoryMap) : {};
  } catch {
    return {};
  }
}

export function saveProactiveHistory(storageKey: string, history: ProactiveHistoryMap): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(storageKey, JSON.stringify(history));
  } catch {
    // ignore storage quota / private mode failures
  }
}
