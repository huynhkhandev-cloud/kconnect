import type { AppConfigService } from '../config/app-config.service';
import { ErrorTrackerService, parseSentryDsn, scrubPiiValue } from './error-tracker.service';
import { MetricsService } from './metrics.service';

function stubConfig(values: Record<string, unknown>): AppConfigService {
  return {
    get: (key: string) => values[key],
  } as unknown as AppConfigService;
}

describe('S5.2 Observability — Sentry envelope scrubbing & Prometheus metrics', () => {
  it('parses Sentry DSN, scrubs PII/secrets, and posts envelope payload', async () => {
    const dsn = parseSentryDsn('https://pub123@o100.ingest.sentry.io/42');
    expect(dsn).toEqual({
      publicKey: 'pub123',
      envelopeUrl: 'https://o100.ingest.sentry.io/api/42/envelope/',
      projectId: '42',
    });

    const scrubbed = scrubPiiValue({
      email: 'alice@example.com',
      authorization: 'Bearer secret-val',
      nested: { password: 'abc', note: 'contact bob@corp.vn' },
    });
    expect(scrubbed).toEqual({
      email: '[redacted-email]',
      authorization: '[REDACTED]',
      nested: { password: '[REDACTED]', note: 'contact [redacted-email]' },
    });

    const sentBodies: string[] = [];
    const fakeFetch = jest.fn((_url: string | URL | Request, init?: RequestInit) => {
      sentBodies.push(typeof init?.body === 'string' ? init.body : '');
      return Promise.resolve(new Response('{}', { status: 200 }));
    }) as unknown as typeof fetch;

    const tracker = new ErrorTrackerService(
      stubConfig({
        NODE_ENV: 'production',
        SENTRY_DSN: 'https://pub123@o100.ingest.sentry.io/42',
        SENTRY_RELEASE: 'kconnect@1.2.3',
      }),
      fakeFetch,
    );

    const ok = await tracker.captureException(new Error('Failed for user alice@example.com'), {
      requestId: 'req-99',
      route: '/api/v1/tickets',
      extra: { api_key: 'top-secret' },
    });

    expect(ok).toBe(true);
    expect(sentBodies).toHaveLength(1);
    expect(sentBodies[0]).toContain('kconnect@1.2.3');
    expect(sentBodies[0]).not.toContain('alice@example.com');
    expect(sentBodies[0]).not.toContain('top-secret');
  });

  it('records HTTP counters, latency histogram, and socket gauges in Prometheus exposition format', () => {
    const metrics = new MetricsService();
    metrics.onModuleInit();
    metrics.recordHttpRequest('GET', 200, 42);
    metrics.recordHttpRequest('POST', 500, 310);
    metrics.setActiveSocketCount(17);

    const text = metrics.renderPrometheus();
    expect(text).toContain('kconnect_http_requests_total{method="GET",status_class="2xx"} 1');
    expect(text).toContain('kconnect_http_requests_total{method="POST",status_class="5xx"} 1');
    expect(text).toContain('kconnect_socket_connections_active 17');
    expect(text).toContain('kconnect_http_request_duration_ms_count 2');
    expect(text).toContain('kconnect_eventloop_lag_p95_ms');

    metrics.onModuleDestroy();
  });
});
