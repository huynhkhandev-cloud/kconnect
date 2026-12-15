const EMAIL_RE = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g;

/**
 * Lightweight zero-dependency Sentry reporter for the embeddable widget (S5.2 / T5.2.1).
 * Never sends visitor PII or message content.
 */
export function reportWidgetError(dsnRaw: string | undefined, err: unknown): void {
  if (!dsnRaw || typeof fetch === 'undefined') return;
  try {
    const parsed = new URL(dsnRaw);
    const projectId = parsed.pathname.replace(/^\/+|\/+$/g, '');
    if (!parsed.username || !projectId) return;
    const envelopeUrl = `${parsed.protocol}//${parsed.host}/api/${projectId}/envelope/`;
    const eventId = `${Date.now().toString(16)}${Math.random().toString(16).slice(2)}`.slice(0, 32);
    const e = err instanceof Error ? err : new Error(String(err));
    const envelope = [
      JSON.stringify({ event_id: eventId, dsn: dsnRaw }),
      JSON.stringify({ type: 'event' }),
      JSON.stringify({
        event_id: eventId,
        platform: 'javascript',
        level: 'error',
        tags: { app: 'widget' },
        exception: {
          values: [
            { type: e.name, value: e.message.replace(EMAIL_RE, '[redacted]').slice(0, 300) },
          ],
        },
      }),
    ].join('\n');

    void fetch(envelopeUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-sentry-envelope',
        'X-Sentry-Auth': `Sentry sentry_version=7, sentry_key=${parsed.username}`,
      },
      body: envelope,
      keepalive: true,
    }).catch(() => undefined);
  } catch {
    // Ignore malformed DSN
  }
}
