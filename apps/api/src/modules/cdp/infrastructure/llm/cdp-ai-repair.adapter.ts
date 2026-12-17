import { createHash } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { AppConfigService } from '../../../../common/config/app-config.service';
import type {
  CdpAiRepairPort,
  CdpAiRepairRequest,
  CdpAiRepairResult,
} from '../../domain/cdp-ai-repair.port';

/**
 * Data-minimised AI cell repair adapter (S9.5, docs/23 §5 stage 5).
 * Sends ONLY `{ fieldType, locale, rawValue }` — never the full customer row.
 * Caches by `(fieldType, sha256(rawValue))` and explicitly allows `value: null` ("cannot_fix").
 */
@Injectable()
export class CdpAiRepairAdapter implements CdpAiRepairPort {
  private readonly cache = new Map<string, CdpAiRepairResult>();

  constructor(private readonly config: AppConfigService) {}

  async repairCell(input: CdpAiRepairRequest): Promise<CdpAiRepairResult> {
    const hash = createHash('sha256').update(input.rawValue, 'utf8').digest('hex').slice(0, 24);
    const cacheKey = `${input.fieldType}:${input.locale}:${hash}`;
    const cached = this.cache.get(cacheKey);
    if (cached) {
      return cached;
    }

    const baseUrl = this.config.get('LLM_BASE_URL');
    const apiKey = this.config.get('LLM_API_KEY');
    let result: CdpAiRepairResult;

    if (baseUrl && apiKey) {
      result = await this.callLlm(baseUrl, apiKey, input);
    } else {
      result = this.deterministicConservativeFallback(input);
    }

    this.cache.set(cacheKey, result);
    return result;
  }

  private async callLlm(
    baseUrl: string,
    apiKey: string,
    input: CdpAiRepairRequest,
  ): Promise<CdpAiRepairResult> {
    try {
      const res = await fetch(`${baseUrl.replace(/\/+$/, '')}/chat/completions`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${apiKey}`,
        },
        signal: AbortSignal.timeout(8_000),
        body: JSON.stringify({
          model: this.config.get('LLM_MODEL'),
          temperature: 0,
          response_format: { type: 'json_object' },
          messages: [
            {
              role: 'system',
              content:
                'You repair malformed customer data cells. Return JSON {"value": string|null, "confidence": 0..1, "reason": string}. NEVER invent missing digits or guess ambiguous phones/emails; return value:null when unsure.',
            },
            {
              role: 'user',
              content: JSON.stringify({
                field_type: input.fieldType,
                locale: input.locale,
                raw_value: input.rawValue,
              }),
            },
          ],
        }),
      });
      if (!res.ok) {
        return this.deterministicConservativeFallback(input);
      }
      const data = (await res.json()) as {
        choices?: Array<{ message?: { content?: string } }>;
      };
      const content = data.choices?.[0]?.message?.content;
      if (!content) {
        return { value: null, confidence: 0, reason: 'cannot_fix' };
      }
      const parsed = JSON.parse(content) as Partial<CdpAiRepairResult>;
      return {
        value: typeof parsed.value === 'string' ? parsed.value : null,
        confidence: typeof parsed.confidence === 'number' ? parsed.confidence : 0,
        reason: typeof parsed.reason === 'string' ? parsed.reason : 'ai_repaired',
      };
    } catch {
      return this.deterministicConservativeFallback(input);
    }
  }

  /**
   * Safe offline fallback: repairs obvious typos like `(at)` -> `@` or `gmail,com` -> `gmail.com`,
   * but NEVER guesses missing phone digits (returns null -> needs_review).
   */
  private deterministicConservativeFallback(input: CdpAiRepairRequest): CdpAiRepairResult {
    if (input.fieldType === 'email') {
      const cleaned = input.rawValue
        .trim()
        .replace(/\s*\(at\)\s*/gi, '@')
        .replace(/,com$/i, '.com')
        .replace(/,vn$/i, '.vn')
        .replace(/\s+/g, '');
      if (/^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/.test(cleaned)) {
        return { value: cleaned.toLowerCase(), confidence: 0.94, reason: 'ai_email_typo_repaired' };
      }
    }
    return { value: null, confidence: 0, reason: 'cannot_fix' };
  }
}
