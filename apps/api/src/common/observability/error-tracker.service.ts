import { randomUUID } from 'node:crypto';
import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { AppConfigService } from '../config/app-config.service';

export const ERROR_TRACKER_FETCH = Symbol('ERROR_TRACKER_FETCH');

const SENSITIVE_KEYS = /password|token|secret|authorization|cookie|api[-_]?key|credit|card/i;
const EMAIL_RE = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g;

export interface ParsedSentryDsn {
  publicKey: string;
  envelopeUrl: string;
  projectId: string;
}

export function parseSentryDsn(dsn: string): ParsedSentryDsn | null {
  try {
    const parsed = new URL(dsn);
    const publicKey = parsed.username;
    const projectId = parsed.pathname.replace(/^\/+|\/+$/g, '');
    if (!publicKey || !projectId) return null;
    const envelopeUrl = `${parsed.protocol}//${parsed.host}/api/${projectId}/envelope/`;
    return { publicKey, envelopeUrl, projectId };
  } catch {
    return null;
  }
}

export function scrubPiiValue(value: unknown, depth = 0): unknown {
  if (depth > 4 || value === null || value === undefined) return value;
  if (typeof value === 'string') {
    return value.replace(EMAIL_RE, '[redacted-email]').slice(0, 500);
  }
  if (Array.isArray(value)) {
    return value.slice(0, 20).map((item) => scrubPiiValue(item, depth + 1));
  }
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = SENSITIVE_KEYS.test(k) ? '[REDACTED]' : scrubPiiValue(v, depth + 1);
    }
    return out;
  }
  return value;
}

export interface ErrorCaptureContext {
  requestId?: string | null;
  route?: string;
  userId?: string | null;
  tags?: Record<string, string>;
  extra?: Record<string, unknown>;
}

/**
 * Lightweight zero-dependency Sentry Envelope reporter with strict PII/secret scrubbing (S5.2 / T5.2.1).
 */
@Injectable()
export class ErrorTrackerService {
  private readonly logger = new Logger(ErrorTrackerService.name);
  private readonly fetchImpl: typeof fetch;
  private capturedCount = 0;

  constructor(
    private readonly config: AppConfigService,
    @Optional()
    @Inject(ERROR_TRACKER_FETCH)
    fetchImpl?: typeof fetch,
  ) {
    this.fetchImpl = fetchImpl ?? ((...args) => fetch(...args));
  }

  getCapturedCount(): number {
    return this.capturedCount;
  }

  async captureException(err: unknown, context: ErrorCaptureContext = {}): Promise<boolean> {
    this.capturedCount++;
    const dsnRaw = this.config.get('SENTRY_DSN');
    if (!dsnRaw) return false;

    const dsn = parseSentryDsn(dsnRaw);
    if (!dsn) return false;

    const eventId = randomUUID().replace(/-/g, '');
    const errorObj = err instanceof Error ? err : new Error(String(err));
    const environment = this.config.get('SENTRY_ENVIRONMENT') ?? this.config.get('NODE_ENV');
    const release = this.config.get('SENTRY_RELEASE') ?? 'kconnect-api@0.1.0';

    const payload = {
      event_id: eventId,
      timestamp: Math.floor(Date.now() / 1000),
      platform: 'node',
      level: 'error',
      environment,
      release,
      server_name: 'kconnect-api',
      tags: {
        ...(context.tags ?? {}),
        ...(context.requestId ? { request_id: context.requestId } : {}),
        ...(context.route ? { route: context.route } : {}),
      },
      user: context.userId ? { id: context.userId } : undefined,
      extra: context.extra ? scrubPiiValue(context.extra) : undefined,
      exception: {
        values: [
          {
            type: errorObj.name,
            value: scrubPiiValue(errorObj.message),
          },
        ],
      },
    };

    const envelope = [
      JSON.stringify({ event_id: eventId, dsn: dsnRaw }),
      JSON.stringify({ type: 'event' }),
      JSON.stringify(payload),
    ].join('\n');

    try {
      const res = await this.fetchImpl(dsn.envelopeUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-sentry-envelope',
          'X-Sentry-Auth': `Sentry sentry_version=7, sentry_key=${dsn.publicKey}, sentry_client=kconnect-api/1.0`,
        },
        body: envelope,
      });
      return res.ok;
    } catch (sendErr) {
      this.logger.warn({ sendErr }, 'Failed to ship error envelope to Sentry');
      return false;
    }
  }
}
