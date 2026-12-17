import type { AiGuardrails } from '@kconnect/shared';
import type { Citation } from './knowledge-provider.port';
import { redactPiiForHubQuery } from './pii-redactor.util';
import { scanDocumentForSecrets } from './secret-guard.util';

export interface OutputGuardrailInput {
  answer: string;
  citations: Citation[];
  guardrails: AiGuardrails;
  requireCitations: boolean;
}

export interface OutputGuardrailResult {
  ok: boolean;
  sanitizedAnswer: string;
  blockedReason: string | null;
}

/**
 * Output guardrails applied to every generated AI answer before sending or suggesting (T7.3.4, docs/21 §4 & §8):
 * - Blocks secret leaks (API keys, private keys, DB credentials)
 * - Blocks banned topics configured by the workspace
 * - Redacts accidental PII in output
 * - Enforces grounded citation requirement (uncited replies convert to handoff!)
 * - Enforces max output length
 */
export function applyOutputGuardrails(input: OutputGuardrailInput): OutputGuardrailResult {
  const raw = input.answer.trim();
  if (raw.length === 0) {
    return { ok: false, sanitizedAnswer: '', blockedReason: 'empty_answer' };
  }

  if (input.requireCitations && input.citations.length === 0) {
    return { ok: false, sanitizedAnswer: '', blockedReason: 'missing_grounded_citation' };
  }

  const secretScan = scanDocumentForSecrets('', raw);
  if (!secretScan.clean) {
    return {
      ok: false,
      sanitizedAnswer: '',
      blockedReason: `secret_detected_in_output:${secretScan.findings[0]?.rule ?? 'secret'}`,
    };
  }

  const lower = raw.toLowerCase();
  for (const topic of input.guardrails.banned_topics ?? []) {
    const clean = topic.trim().toLowerCase();
    if (clean.length > 0 && lower.includes(clean)) {
      return {
        ok: false,
        sanitizedAnswer: '',
        blockedReason: `banned_topic:${clean}`,
      };
    }
  }

  const { redacted } = redactPiiForHubQuery(raw);
  const maxLen = input.guardrails.max_output_chars ?? 1500;
  const trimmed =
    redacted.length > maxLen
      ? `${redacted.slice(0, Math.max(20, maxLen - 1)).trimEnd()}…`
      : redacted;

  return {
    ok: true,
    sanitizedAnswer: trimmed,
    blockedReason: null,
  };
}
