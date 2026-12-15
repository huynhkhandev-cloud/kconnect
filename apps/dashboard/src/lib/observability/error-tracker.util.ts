const EMAIL_RE = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g;

function parseDsn(dsn: string): { publicKey: string; envelopeUrl: string } | null {
  try {
    const parsed = new URL(dsn);
    const projectId = parsed.pathname.replace(/^\/+|\/+$/g, '');
    if (!parsed.username || !projectId) return null;
    return {
      publicKey: parsed.username,
      envelopeUrl: `${parsed.protocol}//${parsed.host}/api/${projectId}/envelope/`,
    };
  } catch {
    return null;
  }
}

/**
 * Lightweight browser Sentry error reporter for Dashboard with PII email redaction (S5.2 / T5.2.1).
 */
export function captureDashboardError(error: unknown, tags: Record<string, string> = {}): void {
  const dsnRaw = process.env.NEXT_PUBLIC_SENTRY_DSN;
  if (!dsnRaw || typeof fetch === 'undefined') return;
  const dsn = parseDsn(dsnRaw);
  if (!dsn) return;

  const errObj = error instanceof Error ? error : new Error(String(error));
  const eventId =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '')
      : `${Date.now().toString(16)}${Math.random().toString(16).slice(2)}`.slice(0, 32);

  const payload = {
    event_id: eventId,
    timestamp: Math.floor(Date.now() / 1000),
    platform: 'javascript',
    level: 'error',
    release: process.env.NEXT_PUBLIC_APP_RELEASE ?? 'kconnect-dashboard@0.1.0',
    tags: { app: 'dashboard', ...tags },
    exception: {
      values: [
        {
          type: errObj.name,
          value: errObj.message.replace(EMAIL_RE, '[redacted-email]').slice(0, 400),
        },
      ],
    },
  };

  const envelope = [
    JSON.stringify({ event_id: eventId, dsn: dsnRaw }),
    JSON.stringify({ type: 'event' }),
    JSON.stringify(payload),
  ].join('\n');

  void fetch(dsn.envelopeUrl, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-sentry-envelope',
      'X-Sentry-Auth': `Sentry sentry_version=7, sentry_key=${dsn.publicKey}`,
    },
    body: envelope,
    keepalive: true,
  }).catch(() => undefined);
}
