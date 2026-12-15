import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { TICKET_LANGUAGES, TICKET_PRIORITIES, TICKET_SENTIMENTS } from '@kconnect/shared';
import { z } from 'zod';
import { AppConfigService } from '../../../common/config/app-config.service';
import { redactPiiForLlm } from '../domain/pii-redactor.util';
import {
  LLM_HTTP_CLIENT,
  type ClassifyTicketInput,
  type LlmChatCompletionRequest,
  type LlmHttpClient,
  type TicketClassificationResult,
  type TicketClassifier,
} from '../domain/ticket-classifier.port';

const LLM_TIMEOUT_MS = 8_000;

const llmOutputSchema = z
  .object({
    category_slug: z.string().nullable().optional(),
    priority: z.enum(TICKET_PRIORITIES).nullable().optional(),
    sentiment: z.enum(TICKET_SENTIMENTS).default('neutral'),
    language: z.enum(TICKET_LANGUAGES).default('unknown'),
    confidence: z.number().min(0).max(1),
    rationale: z.string().max(300).default('Classified by LLM'),
  })
  .strict();

@Injectable()
export class FetchLlmHttpClient implements LlmHttpClient {
  async completeJson(req: LlmChatCompletionRequest): Promise<string> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), req.timeoutMs);
    try {
      const endpoint = `${req.baseUrl.replace(/\/+$/, '')}/chat/completions`;
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${req.apiKey}`,
        },
        body: JSON.stringify({
          model: req.model,
          temperature: 0,
          response_format: { type: 'json_object' },
          messages: [
            { role: 'system', content: req.systemPrompt },
            { role: 'user', content: req.userPrompt },
          ],
        }),
        signal: controller.signal,
      });

      if (!response.ok) {
        throw new Error(`LLM HTTP ${response.status}`);
      }

      const payload = (await response.json()) as {
        choices?: Array<{ message?: { content?: string } }>;
      };
      const content = payload.choices?.[0]?.message?.content;
      if (typeof content !== 'string' || content.trim().length === 0) {
        throw new Error('LLM returned empty content');
      }
      return content;
    } finally {
      clearTimeout(timer);
    }
  }
}

@Injectable()
export class LlmClassifierAdapter implements TicketClassifier {
  readonly key = 'llm' as const;
  private readonly logger = new Logger(LlmClassifierAdapter.name);
  private readonly minuteWindowTimestamps: number[] = [];
  private currentDayKey = '';
  private dailyCallCount = 0;

  constructor(
    private readonly config: AppConfigService,
    @Optional()
    @Inject(LLM_HTTP_CLIENT)
    private readonly httpClient?: LlmHttpClient,
  ) {}

  isAvailable(): boolean {
    if (!this.config.get('FEATURE_AI_CLASSIFIER')) return false;
    const baseUrl = this.config.get('LLM_BASE_URL');
    const apiKey = this.config.get('LLM_API_KEY');
    return Boolean(baseUrl && apiKey);
  }

  private consumeRateBudget(now = Date.now()): boolean {
    const maxPerMin = this.config.get('LLM_MAX_CALLS_PER_MIN');
    const maxPerDay = this.config.get('LLM_MAX_CALLS_PER_DAY');

    const cutoff = now - 60_000;
    while (this.minuteWindowTimestamps.length > 0 && this.minuteWindowTimestamps[0]! < cutoff) {
      this.minuteWindowTimestamps.shift();
    }

    const dayKey = new Date(now).toISOString().slice(0, 10);
    if (this.currentDayKey !== dayKey) {
      this.currentDayKey = dayKey;
      this.dailyCallCount = 0;
    }

    if (this.minuteWindowTimestamps.length >= maxPerMin || this.dailyCallCount >= maxPerDay) {
      return false;
    }

    this.minuteWindowTimestamps.push(now);
    this.dailyCallCount += 1;
    return true;
  }

  async classify(input: ClassifyTicketInput): Promise<TicketClassificationResult> {
    if (!this.isAvailable() || !this.httpClient) {
      throw new Error('LLM classifier is disabled or unconfigured');
    }
    if (!this.consumeRateBudget()) {
      throw new Error('LLM classifier rate or daily cost budget exceeded');
    }

    const redactedSubject = redactPiiForLlm(input.subject);
    const redactedMessage = redactPiiForLlm(input.message);
    const categoryCatalog = input.categories.map((c) => `${c.slug} (${c.name})`).join(', ');

    const systemPrompt = [
      'You are a support ticket triage classifier.',
      'Return ONLY a strict JSON object with keys:',
      'category_slug (string|null), priority ("low"|"normal"|"high"|"urgent"|null), sentiment ("positive"|"neutral"|"negative"), language ("vi"|"en"|"unknown"), confidence (0..1), rationale (short string).',
      `Valid category_slug options: ${categoryCatalog || 'none'}.`,
    ].join(' ');

    const userPrompt = `Subject: ${redactedSubject}\nMessage: ${redactedMessage}`;

    const rawJson = await this.httpClient.completeJson({
      baseUrl: this.config.get('LLM_BASE_URL')!,
      apiKey: this.config.get('LLM_API_KEY')!,
      model: this.config.get('LLM_MODEL'),
      systemPrompt,
      userPrompt,
      timeoutMs: LLM_TIMEOUT_MS,
    });

    const parsed = llmOutputSchema.parse(JSON.parse(rawJson));
    const matchedCat = parsed.category_slug
      ? input.categories.find(
          (c) =>
            c.slug.toLowerCase() === parsed.category_slug!.toLowerCase() ||
            c.name.toLowerCase() === parsed.category_slug!.toLowerCase(),
        )
      : undefined;

    this.logger.debug(
      {
        ticket_id: input.ticketId,
        provider: 'llm',
        confidence: parsed.confidence,
        category_slug: matchedCat?.slug ?? null,
      },
      'LLM ticket classification completed',
    );

    return {
      provider: 'llm',
      suggestedCategoryId: matchedCat?.id ?? null,
      suggestedCategoryName: matchedCat?.name ?? null,
      suggestedPriority: parsed.priority ?? null,
      sentiment: parsed.sentiment,
      language: parsed.language,
      confidence: Math.round(parsed.confidence * 100) / 100,
      rationale: parsed.rationale,
    };
  }
}
