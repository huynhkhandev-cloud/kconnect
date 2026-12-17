import { Injectable, Logger } from '@nestjs/common';
import { AppConfigService } from '../../../../common/config/app-config.service';
import { AppError } from '../../../../common/errors/app-error.util';
import { isSameOriginRedirect, validateHubBaseUrl } from '../../domain/hub-ssrf-guard.util';

export interface ContextHubRequestOptions {
  workspaceId: string;
  baseUrl: string;
  path: string;
  method: 'GET' | 'POST' | 'PATCH' | 'DELETE';
  apiKey: string;
  body?: unknown;
  formData?: FormData;
  timeoutKind: 'query' | 'ingest';
  maxRetries?: number;
}

export interface ContextHubResponse<T = unknown> {
  status: number;
  data: T;
  headers: Headers;
}

interface BreakerState {
  consecutiveFailures: number;
  openedUntilMs: number;
}

const CIRCUIT_BREAKER_THRESHOLD = 5;
const CIRCUIT_BREAKER_COOLDOWN_MS = 60_000;
const BASE_RETRY_DELAY_MS = 150;
const MAX_RETRY_AFTER_MS = 5_000;

/**
 * Hardened HTTP client for Trizy Context Hub (S7.1 / T7.1.3, docs/21 §8–§9):
 * - Enforces HTTPS & host allow-list (`CONTEXT_HUB_ALLOWED_HOSTS`)
 * - Blocks cross-host redirects (`redirect: 'manual'`)
 * - 5s query / 30s ingest timeouts
 * - Exponential backoff retry on 429 / 5xx honouring `Retry-After`
 * - Per-workspace circuit breaker opening after 5 consecutive failures
 */
@Injectable()
export class ContextHubClient {
  private readonly logger = new Logger(ContextHubClient.name);
  private readonly breakers = new Map<string, BreakerState>();
  private clock: () => number = () => Date.now();
  private sleepFn: (ms: number) => Promise<void> = (ms) =>
    new Promise((resolve) => setTimeout(resolve, ms));

  constructor(private readonly config: AppConfigService) {}

  setTestHooks(hooks: { clock?: () => number; sleep?: (ms: number) => Promise<void> }): void {
    if (hooks.clock) this.clock = hooks.clock;
    if (hooks.sleep) this.sleepFn = hooks.sleep;
  }

  resetCircuitBreaker(workspaceId?: string): void {
    if (workspaceId) {
      this.breakers.delete(workspaceId);
    } else {
      this.breakers.clear();
    }
  }

  isCircuitOpen(workspaceId: string): boolean {
    const state = this.breakers.get(workspaceId);
    if (!state) return false;
    return state.openedUntilMs > this.clock();
  }

  validateBaseUrl(rawUrl: string): string {
    const allowedHosts = this.config
      .get('CONTEXT_HUB_ALLOWED_HOSTS')
      .split(',')
      .map((h) => h.trim())
      .filter(Boolean);
    const allowHttpLocalhost = this.config.get('NODE_ENV') !== 'production';
    const check = validateHubBaseUrl(rawUrl, { allowedHosts, allowHttpLocalhost });
    if (!check.ok || !check.normalizedUrl) {
      throw new AppError(
        'business_rule_violated',
        check.reason ?? 'Context Hub URL rejected by egress policy',
      );
    }
    return check.normalizedUrl;
  }

  async request<T = unknown>(opts: ContextHubRequestOptions): Promise<ContextHubResponse<T>> {
    if (this.isCircuitOpen(opts.workspaceId)) {
      throw new AppError(
        'service_unavailable',
        'Context Hub circuit breaker is open for this workspace',
      );
    }

    const baseUrl = this.validateBaseUrl(opts.baseUrl);
    const normalizedPath = opts.path.startsWith('/') ? opts.path : `/${opts.path}`;
    const targetUrl = `${baseUrl}${normalizedPath}`;
    const timeoutMs =
      opts.timeoutKind === 'ingest'
        ? this.config.get('CONTEXT_HUB_INGEST_TIMEOUT_MS')
        : this.config.get('CONTEXT_HUB_QUERY_TIMEOUT_MS');
    const maxRetries = opts.maxRetries ?? 2;

    let lastError: unknown;
    for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
      try {
        const headers: Record<string, string> = {
          Authorization: `Bearer ${opts.apiKey}`,
          Accept: 'application/json',
        };
        let fetchBody: string | FormData | undefined;
        if (opts.formData) {
          fetchBody = opts.formData;
        } else if (opts.body !== undefined) {
          headers['Content-Type'] = 'application/json';
          fetchBody = JSON.stringify(opts.body);
        }

        const res = await fetch(targetUrl, {
          method: opts.method,
          headers,
          body: fetchBody,
          redirect: 'manual',
          signal: AbortSignal.timeout(timeoutMs),
        });

        // Guard against cross-host redirects (SSRF defence)
        if (res.status >= 300 && res.status < 400) {
          const location = res.headers.get('location') ?? '';
          if (!location || !isSameOriginRedirect(targetUrl, location)) {
            this.recordFailure(opts.workspaceId);
            throw new AppError(
              'business_rule_violated',
              'Context Hub attempted a disallowed cross-origin redirect',
            );
          }
          throw new AppError('service_unavailable', `Unexpected redirect (${res.status}) from hub`);
        }

        // Retry on 429 / 5xx honouring Retry-After
        if (res.status === 429 || res.status >= 500) {
          if (attempt < maxRetries) {
            const delayMs = this.computeRetryDelayMs(res.headers.get('retry-after'), attempt);
            await this.sleepFn(delayMs);
            continue;
          }
          this.recordFailure(opts.workspaceId);
          throw new AppError('service_unavailable', `Context Hub returned HTTP ${res.status}`);
        }

        const rawText = await res.text();
        let parsed: unknown = null;
        if (rawText.trim().length > 0) {
          try {
            parsed = JSON.parse(rawText);
          } catch {
            parsed = { raw: rawText };
          }
        }

        if (res.status === 401 || res.status === 403) {
          throw new AppError('forbidden', `Context Hub rejected credentials (HTTP ${res.status})`);
        }

        if (!res.ok) {
          throw new AppError(
            'business_rule_violated',
            `Context Hub request failed with HTTP ${res.status}`,
          );
        }

        this.recordSuccess(opts.workspaceId);
        return { status: res.status, data: parsed as T, headers: res.headers };
      } catch (err) {
        if (
          err instanceof AppError &&
          (err.code === 'forbidden' || err.code === 'business_rule_violated')
        ) {
          throw err;
        }
        lastError = err;
        const isTimeoutOrNetwork = !(err instanceof AppError) || err.code === 'service_unavailable';
        if (isTimeoutOrNetwork && attempt < maxRetries) {
          await this.sleepFn(BASE_RETRY_DELAY_MS * Math.pow(2, attempt));
          continue;
        }
        this.recordFailure(opts.workspaceId);
        if (err instanceof AppError) {
          throw err;
        }
        this.logger.warn(
          { workspaceId: opts.workspaceId, path: normalizedPath, attempt },
          'Context Hub request failed after retries',
        );
        throw new AppError('service_unavailable', 'Context Hub is unreachable or timed out');
      }
    }

    throw lastError instanceof AppError
      ? lastError
      : new AppError('service_unavailable', 'Context Hub request failed');
  }

  private computeRetryDelayMs(retryAfterHeader: string | null, attempt: number): number {
    if (retryAfterHeader) {
      const secs = Number(retryAfterHeader);
      if (Number.isFinite(secs) && secs >= 0) {
        return Math.min(MAX_RETRY_AFTER_MS, Math.max(50, Math.trunc(secs * 1000)));
      }
    }
    return Math.min(MAX_RETRY_AFTER_MS, BASE_RETRY_DELAY_MS * Math.pow(2, attempt));
  }

  private recordSuccess(workspaceId: string): void {
    this.breakers.delete(workspaceId);
  }

  private recordFailure(workspaceId: string): void {
    const prev = this.breakers.get(workspaceId) ?? {
      consecutiveFailures: 0,
      openedUntilMs: 0,
    };
    const nextCount = prev.consecutiveFailures + 1;
    this.breakers.set(workspaceId, {
      consecutiveFailures: nextCount,
      openedUntilMs:
        nextCount >= CIRCUIT_BREAKER_THRESHOLD ? this.clock() + CIRCUIT_BREAKER_COOLDOWN_MS : 0,
    });
  }
}
