/**
 * KConnect Baseline Load Test (S5.5 / T5.5.1, docs/13-testing.md §7, docs/14-deployment.md §10)
 * Target: 50 concurrent agents, 500 concurrent widget visitors, 20 msg/s peak.
 *
 * Usage:
 *   k6 run -e API_URL=https://staging-api.example.com \
 *          -e AGENT_TOKEN=<jwt> \
 *          -e LOAD_TEST_TICKET_ID=<ticket_object_id> \
 *          -e WIDGET_CHANNEL_TOKEN=<ch_pub_...> \
 *          -e WIDGET_ORIGIN=https://staging-shop.example.com \
 *          ops/perf/k6-baseline.js
 */
import http from 'k6/http';
import { check, sleep } from 'k6';

const API_URL = (__ENV.API_URL || 'http://127.0.0.1:4000').replace(/\/+$/, '');
const AGENT_TOKEN = __ENV.AGENT_TOKEN || '';
const LOAD_TEST_TICKET_ID = __ENV.LOAD_TEST_TICKET_ID || '';
const WIDGET_CHANNEL_TOKEN = __ENV.WIDGET_CHANNEL_TOKEN || '';
const WIDGET_ORIGIN = __ENV.WIDGET_ORIGIN || 'https://staging-shop.example.com';

export const options = {
  scenarios: {
    agents_inbox: {
      executor: 'ramping-vus',
      exec: 'agentFlow',
      startVUs: 5,
      stages: [
        { duration: '1m', target: 50 },
        { duration: '5m', target: 50 },
        { duration: '30s', target: 0 },
      ],
    },
    widget_visitors: {
      executor: 'ramping-vus',
      exec: 'visitorFlow',
      startVUs: 25,
      stages: [
        { duration: '1m', target: 500 },
        { duration: '5m', target: 500 },
        { duration: '30s', target: 0 },
      ],
    },
    message_throughput: {
      executor: 'constant-arrival-rate',
      exec: 'messageFlow',
      rate: 20,
      timeUnit: '1s',
      duration: '5m',
      preAllocatedVUs: 20,
      maxVUs: 60,
    },
  },
  thresholds: {
    http_req_failed: ['rate<0.005'],
    'http_req_duration{group:::agent_inbox}': ['p(95)<300'],
    'http_req_duration{group:::widget_session}': ['p(95)<400'],
    'http_req_duration{group:::message_roundtrip}': ['p(95)<500'],
    'http_req_duration{group:::health}': ['p(95)<100'],
  },
};

export function agentFlow() {
  const health = http.get(`${API_URL}/api/v1/health`, { tags: { group: 'health' } });
  check(health, { 'health 200': (r) => r.status === 200 });

  if (AGENT_TOKEN) {
    const inbox = http.get(`${API_URL}/api/v1/tickets?view=all&limit=30`, {
      headers: { Authorization: `Bearer ${AGENT_TOKEN}` },
      tags: { group: 'agent_inbox' },
    });
    check(inbox, { 'inbox 200': (r) => r.status === 200 });

    const counts = http.get(`${API_URL}/api/v1/tickets/counts`, {
      headers: { Authorization: `Bearer ${AGENT_TOKEN}` },
      tags: { group: 'agent_inbox' },
    });
    check(counts, { 'counts 200': (r) => r.status === 200 });
  }

  sleep(1);
}

export function visitorFlow() {
  if (!WIDGET_CHANNEL_TOKEN) {
    const kb = http.get(`${API_URL}/api/v1/kb/public/articles?limit=10`, {
      tags: { group: 'widget_session' },
    });
    check(kb, { 'kb public 200': (r) => r.status === 200 });
    sleep(2);
    return;
  }

  const visitorId = `k6_vis_${__VU}_${__ITER}`;
  const sessionRes = http.post(
    `${API_URL}/api/v1/widget/sessions`,
    JSON.stringify({
      channel_token: WIDGET_CHANNEL_TOKEN,
      visitor_id: visitorId,
      language: 'vi',
    }),
    {
      headers: {
        'Content-Type': 'application/json',
        Origin: WIDGET_ORIGIN,
      },
      tags: { group: 'widget_session' },
    },
  );
  check(sessionRes, { 'widget session 200/201': (r) => r.status === 200 || r.status === 201 });
  sleep(2.5);
}

export function messageFlow() {
  if (!AGENT_TOKEN || !LOAD_TEST_TICKET_ID) {
    const ready = http.get(`${API_URL}/api/v1/ready`, {
      tags: { group: 'message_roundtrip' },
    });
    check(ready, { 'ready 200': (r) => r.status === 200 });
    return;
  }

  const clientMessageId = `k6_msg_${__VU}_${__ITER}_${Date.now()}`;
  const res = http.post(
    `${API_URL}/api/v1/tickets/${LOAD_TEST_TICKET_ID}/messages`,
    JSON.stringify({
      type: 'note',
      content: `Load test heartbeat ${clientMessageId}`,
      client_message_id: clientMessageId,
    }),
    {
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${AGENT_TOKEN}`,
      },
      tags: { group: 'message_roundtrip' },
    },
  );
  check(res, { 'message 200/201': (r) => r.status === 200 || r.status === 201 });
}
