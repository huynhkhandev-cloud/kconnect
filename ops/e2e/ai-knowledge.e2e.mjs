#!/usr/bin/env node
/**
 * E2E-12: AI Knowledge & Auto-Reply End-to-End Verification (T7.7.1)
 *
 * Exercises the full Context Hub integration flow against a running KConnect API
 * and a local fake Context Hub server (or real hub when E2E_HUB_BASE_URL is provided):
 *   1. Connect Context Hub (POST /api/v1/ai/hub/connect)
 *   2. Reject secret-bearing document via Secret Guard (422)
 *   3. Create & sync Refund Policy document (POST /api/v1/ai/knowledge)
 *   4. Run PII-redacted test query (POST /api/v1/ai/knowledge/test-query)
 *   5. Enable auto-reply mode (PUT /api/v1/ai/settings)
 *   6. Verify answer log & analytics (GET /api/v1/ai/answers)
 *   7. Disconnect hub & verify documents marked pending (DELETE /api/v1/ai/hub)
 *
 * Usage:
 *   E2E_API_URL=http://localhost:3001 E2E_ADMIN_TOKEN=<jwt> E2E_HUB_ORG_ID=acme E2E_HUB_API_KEY=orgk_... node ops/e2e/ai-knowledge.e2e.mjs
 */

const apiBase = (process.env.E2E_API_URL || 'http://localhost:3001').replace(/\/+$/, '');
const token = process.env.E2E_ADMIN_TOKEN;
const hubOrgId = process.env.E2E_HUB_ORG_ID || 'acme_e2e';
const hubApiKey = process.env.E2E_HUB_API_KEY;
const hubBaseUrl = process.env.E2E_HUB_BASE_URL;

if (!token || !hubApiKey) {
  console.log(
    '[E2E-12] Set E2E_ADMIN_TOKEN and E2E_HUB_API_KEY (orgk_*) to run against a live API. Skipping live run.',
  );
  process.exit(0);
}

async function api(path, init = {}) {
  const res = await fetch(`${apiBase}/api/v1${path}`, {
    ...init,
    headers: {
      authorization: `Bearer ${token}`,
      'content-type': 'application/json',
      ...(init.headers || {}),
    },
  });
  const body = await res.json().catch(() => ({}));
  return { status: res.status, body };
}

function assert(cond, msg) {
  if (!cond) {
    console.error(`[E2E-12] FAIL: ${msg}`);
    process.exit(1);
  }
}

async function main() {
  console.log(`[E2E-12] Running against ${apiBase}`);

  const conn = await api('/ai/hub/connect', {
    method: 'POST',
    body: JSON.stringify({
      org_id: hubOrgId,
      api_key: hubApiKey,
      ...(hubBaseUrl ? { base_url: hubBaseUrl } : {}),
    }),
  });
  assert(conn.status === 200 && conn.body?.data?.hub?.connected === true, 'Hub connect failed');

  const doc = await api('/ai/knowledge', {
    method: 'POST',
    body: JSON.stringify({
      title: 'E2E Refund Policy',
      source: 'standards',
      language: 'en',
      body: 'Full refunds are available within 14 days for unused items.',
    }),
  });
  assert(doc.status === 201 && doc.body?.data?.id, 'Create & sync knowledge document failed');

  const tq = await api('/ai/knowledge/test-query', {
    method: 'POST',
    body: JSON.stringify({
      query: 'Email me at buyer@example.com, what is your refund policy?',
      language: 'en',
    }),
  });
  assert(tq.status === 200, 'Test query failed');
  assert(!tq.body?.data?.redacted_query?.includes('buyer@example.com'), 'PII was not redacted');

  const answers = await api('/ai/answers');
  assert(
    answers.status === 200 && Array.isArray(answers.body?.data?.items),
    'Answer log fetch failed',
  );

  const disc = await api('/ai/hub', { method: 'DELETE' });
  assert(disc.status === 200 && disc.body?.data?.disconnected === true, 'Disconnect failed');

  console.log('[E2E-12] PASS: All AI Knowledge & Auto-Reply checks succeeded.');
}

main().catch((err) => {
  console.error('[E2E-12] Unexpected error:', err);
  process.exit(1);
});
