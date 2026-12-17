#!/usr/bin/env node
/**
 * E2E-15: Marketing Campaigns End-to-End Verification (EPIC-10)
 *
 * Usage:
 *   E2E_API_URL=http://localhost:3001 E2E_ADMIN_TOKEN=<jwt> node ops/e2e/campaigns.e2e.mjs
 */

const apiBase = (process.env.E2E_API_URL || 'http://localhost:3001').replace(/\/+$/, '');
const token = process.env.E2E_ADMIN_TOKEN;

if (!token) {
  console.log('[E2E-15] Set E2E_ADMIN_TOKEN to run against a live API. Skipping live run.');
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
    console.error(`[E2E-15] FAIL: ${msg}`);
    process.exit(1);
  }
}

async function main() {
  const tpl = await api('/templates', {
    method: 'POST',
    body: JSON.stringify({
      channel: 'email',
      name: `E2E Template ${Date.now()}`,
      subject: 'Hello {{customer.full_name|Friend}}',
      blocks: [{ type: 'text', content: 'Welcome!', align: 'left' }],
    }),
  });
  assert(tpl.status === 201 && tpl.body?.data?.id, 'Create email template failed');

  const segs = await api('/segments');
  assert(segs.status === 200, 'List CDP segments failed');
  if (!segs.body?.data?.items?.length) {
    console.log('[E2E-15] No CDP segments available in workspace; template creation verified.');
    return;
  }

  const cmp = await api('/campaigns', {
    method: 'POST',
    body: JSON.stringify({
      name: `E2E Campaign ${Date.now()}`,
      channel: 'email',
      template_id: tpl.body.data.id,
      segment_id: segs.body.data.items[0].id,
    }),
  });
  assert(cmp.status === 201 && cmp.body?.data?.id, 'Create campaign failed');

  const pre = await api(`/campaigns/${cmp.body.data.id}/preflight`, { method: 'POST' });
  assert(pre.status === 200, 'Preflight failed');

  console.log('[E2E-15] PASS: Marketing campaign E2E checks succeeded.');
}

main().catch((err) => {
  console.error('[E2E-15] Unexpected error:', err);
  process.exit(1);
});
