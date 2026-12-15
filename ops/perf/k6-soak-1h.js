/**
 * KConnect 1-Hour Soak Test (S5.5 / T5.5.2, docs/13-testing.md §7)
 * Sustained steady load for 60 minutes watching memory, event-loop lag, and socket counts
 * via /api/v1/metrics to detect memory leaks, handle leaks, or latency drift.
 *
 * Usage:
 *   k6 run -e API_URL=https://staging-api.example.com \
 *          -e AGENT_TOKEN=<jwt> \
 *          -e METRICS_BEARER_TOKEN=<prometheus-scrape-token> \
 *          ops/perf/k6-soak-1h.js
 */
import http from 'k6/http';
import { check, sleep } from 'k6';
import { Trend } from 'k6/metrics';

const API_URL = (__ENV.API_URL || 'http://127.0.0.1:4000').replace(/\/+$/, '');
const AGENT_TOKEN = __ENV.AGENT_TOKEN || '';
const METRICS_BEARER_TOKEN = __ENV.METRICS_BEARER_TOKEN || '';

const heapUsedMb = new Trend('kconnect_heap_used_mb');
const rssMb = new Trend('kconnect_rss_mb');
const eventLoopLagP95Ms = new Trend('kconnect_event_loop_lag_p95_ms');
const activeSockets = new Trend('kconnect_active_sockets');

function extractMetric(body, metricName) {
  const re = new RegExp(`^${metricName}\\s+([0-9.eE+-]+)$`, 'm');
  const match = body.match(re);
  return match ? Number(match[1]) : null;
}

export const options = {
  scenarios: {
    steady_load: {
      executor: 'ramping-vus',
      exec: 'soakIteration',
      stages: [
        { duration: '2m', target: 30 },
        { duration: '56m', target: 30 },
        { duration: '2m', target: 0 },
      ],
    },
    metrics_observer: {
      executor: 'constant-arrival-rate',
      exec: 'observeMetrics',
      rate: 2,
      timeUnit: '1m',
      duration: '60m',
      preAllocatedVUs: 1,
      maxVUs: 2,
    },
  },
  thresholds: {
    http_req_failed: ['rate<0.005'],
    http_req_duration: ['p(95)<500', 'p(99)<1000'],
    kconnect_event_loop_lag_p95_ms: ['p(95)<100'],
  },
};

export function soakIteration() {
  const ready = http.get(`${API_URL}/api/v1/ready`);
  check(ready, { 'ready 200': (r) => r.status === 200 });

  if (AGENT_TOKEN) {
    const tickets = http.get(`${API_URL}/api/v1/tickets?limit=20`, {
      headers: { Authorization: `Bearer ${AGENT_TOKEN}` },
    });
    check(tickets, { 'tickets 200': (r) => r.status === 200 });
  }

  const kb = http.get(`${API_URL}/api/v1/kb/public/categories`);
  check(kb, { 'kb categories 200': (r) => r.status === 200 });

  sleep(1.5);
}

export function observeMetrics() {
  if (!METRICS_BEARER_TOKEN) {
    return;
  }

  const res = http.get(`${API_URL}/api/v1/metrics`, {
    headers: { Authorization: `Bearer ${METRICS_BEARER_TOKEN}` },
  });
  check(res, { 'metrics 200': (r) => r.status === 200 });

  if (res.status === 200 && typeof res.body === 'string') {
    const heapBytes = extractMetric(res.body, 'kconnect_process_heap_used_bytes');
    const rssBytes = extractMetric(res.body, 'kconnect_process_resident_memory_bytes');
    const lagMs = extractMetric(res.body, 'kconnect_eventloop_lag_p95_ms');
    const sockets = extractMetric(res.body, 'kconnect_socket_connections_active');

    if (heapBytes !== null) heapUsedMb.add(heapBytes / (1024 * 1024));
    if (rssBytes !== null) rssMb.add(rssBytes / (1024 * 1024));
    if (lagMs !== null) eventLoopLagP95Ms.add(lagMs);
    if (sockets !== null) activeSockets.add(sockets);
  }
}
