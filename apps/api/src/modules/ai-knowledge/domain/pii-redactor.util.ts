const EMAIL_RE = /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi;
// Matches Vietnamese mobile/landline (03/05/07/08/09/+84) and international phone numbers (9-15 digits)
const PHONE_RE = /(?:\+?\d{1,3}[\s.-]?)?(?:\(?\d{2,4}\)?[\s.-]?)\d{3,4}[\s.-]?\d{3,4}\b/g;
// Matches credit/debit card numbers (13-19 digits with optional spaces or dashes)
const CARD_RE = /\b(?:\d[ -]*?){13,19}\b/g;

export interface RedactionResult {
  redacted: string;
  redactionCount: number;
}

/**
 * Redacts customer PII (emails, phone numbers, card-like numbers) before sending `task`
 * to Context Hub (T7.3.2, docs/21 §4 & §8).
 */
export function redactPiiForHubQuery(input: string): RedactionResult {
  let count = 0;

  let text = input.replace(EMAIL_RE, () => {
    count += 1;
    return '[REDACTED_EMAIL]';
  });

  text = text.replace(CARD_RE, (match) => {
    const digits = match.replace(/\D/g, '');
    if (digits.length >= 13 && digits.length <= 19) {
      count += 1;
      return '[REDACTED_CARD]';
    }
    return match;
  });

  text = text.replace(PHONE_RE, (match) => {
    const digits = match.replace(/\D/g, '');
    if (digits.length >= 9 && digits.length <= 15) {
      count += 1;
      return '[REDACTED_PHONE]';
    }
    return match;
  });

  return { redacted: text.trim(), redactionCount: count };
}

export function buildHubTaskQuery(params: {
  latestMessage: string;
  subject?: string | null;
  recentHistory?: Array<{ role: 'contact' | 'agent' | 'bot'; content: string }>;
}): RedactionResult {
  const parts: string[] = [];
  if (params.subject && params.subject.trim().length > 0) {
    parts.push(`Subject: ${params.subject.trim()}`);
  }
  const history = (params.recentHistory ?? []).slice(-3);
  if (history.length > 0) {
    const summary = history.map((m) => `${m.role}: ${m.content.trim().slice(0, 240)}`).join(' | ');
    parts.push(`Context: ${summary}`);
  }
  parts.push(`Question: ${params.latestMessage.trim()}`);

  return redactPiiForHubQuery(parts.join('\n').slice(0, 1500));
}
