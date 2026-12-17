import type { AiGuardrails, AiMode, HubConnectionStatus } from '@kconnect/shared';

export interface AutoReplyPolicyInput {
  mode: AiMode;
  planAllowsAutoReply: boolean;
  planAllowsSuggest: boolean;
  hubStatus: HubConnectionStatus;
  circuitBreakerOpen: boolean;
  channelId: string;
  optedInChannelIds: string[];
  isWithinBusinessHours: boolean;
  ticketStatus: string;
  ticketAssigneeId: string | null;
  ticketAiState: string;
  botReplyCountOnTicket: number;
  customerMessage: string;
  guardrails: AiGuardrails;
}

export type AutoReplyDecision =
  | { action: 'auto_reply' }
  | { action: 'suggest_only'; reason: string }
  | { action: 'handoff'; reason: string }
  | { action: 'skip'; reason: string };

const STRONGLY_NEGATIVE_PHRASES = [
  'scam',
  'fraud',
  'lawsuit',
  'sue you',
  'terrible',
  'worst service',
  'unacceptable',
  'lừa đảo',
  'kiện',
  'quá tệ',
  'tồi tệ',
  'bực mình',
  'hoàn tiền ngay',
];

export function detectHumanHandoffRequest(message: string, handoffPhrases: string[]): boolean {
  const lower = message.toLowerCase();
  return handoffPhrases.some((phrase) => {
    const clean = phrase.trim().toLowerCase();
    return clean.length > 0 && lower.includes(clean);
  });
}

export function detectStronglyNegativeSentiment(message: string): boolean {
  const lower = message.toLowerCase();
  return STRONGLY_NEGATIVE_PHRASES.some((phrase) => lower.includes(phrase));
}

/**
 * Pure decision matrix for AI auto-reply vs suggest vs handoff vs skip (T7.3.1, docs/21 §4).
 */
export function evaluateAutoReplyPolicy(input: AutoReplyPolicyInput): AutoReplyDecision {
  if (input.mode === 'off') {
    return { action: 'skip', reason: 'ai_mode_off' };
  }

  if (input.ticketAiState === 'handoff') {
    return { action: 'skip', reason: 'ticket_already_handed_off' };
  }

  if (
    input.ticketStatus === 'pending' ||
    input.ticketStatus === 'solved' ||
    input.ticketStatus === 'closed'
  ) {
    return { action: 'skip', reason: `ticket_status_${input.ticketStatus}` };
  }

  if (input.optedInChannelIds.length > 0 && !input.optedInChannelIds.includes(input.channelId)) {
    return { action: 'skip', reason: 'channel_not_opted_in' };
  }

  if (input.hubStatus !== 'ok' || input.circuitBreakerOpen) {
    return { action: 'skip', reason: 'hub_unhealthy_or_circuit_open' };
  }

  // Suggest-only mode
  if (input.mode === 'suggest') {
    if (!input.planAllowsSuggest) {
      return { action: 'skip', reason: 'plan_missing_ai_suggest_replies' };
    }
    return { action: 'suggest_only', reason: 'workspace_suggest_mode' };
  }

  // Auto modes (`auto` or `auto_outside_hours`)
  if (input.mode === 'auto_outside_hours' && input.isWithinBusinessHours) {
    return input.planAllowsSuggest
      ? { action: 'suggest_only', reason: 'within_business_hours' }
      : { action: 'skip', reason: 'within_business_hours' };
  }

  if (input.ticketAssigneeId) {
    return input.planAllowsSuggest
      ? { action: 'suggest_only', reason: 'ticket_assigned_to_human' }
      : { action: 'skip', reason: 'ticket_assigned_to_human' };
  }

  if (!input.planAllowsAutoReply) {
    return input.planAllowsSuggest
      ? { action: 'suggest_only', reason: 'plan_missing_ai_auto_reply' }
      : { action: 'skip', reason: 'plan_missing_ai_auto_reply' };
  }

  if (detectHumanHandoffRequest(input.customerMessage, input.guardrails.handoff_phrases)) {
    return { action: 'handoff', reason: 'customer_requested_human' };
  }

  if (detectStronglyNegativeSentiment(input.customerMessage)) {
    return { action: 'handoff', reason: 'negative_sentiment_detected' };
  }

  if (input.botReplyCountOnTicket >= input.guardrails.max_replies_per_ticket) {
    return { action: 'handoff', reason: 'max_bot_replies_reached' };
  }

  return { action: 'auto_reply' };
}
