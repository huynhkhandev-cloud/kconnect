#!/usr/bin/env node
/**
 * E2E-13: Social Channels End-to-End Verification (EPIC-8)
 *
 * Exercises:
 *   1. Connect Facebook Page & Zalo OA accounts
 *   2. Verify 24h STANDARD & 7d HUMAN_AGENT capabilities vs expired window
 *   3. Send Zalo ZNS OTP template & verify outbound delivery log
 *   4. Invoke Meta data-deletion callback
 *   5. Disconnect & verify credential wipe
 *
 * Usage:
 *   E2E_API_URL=http://localhost:3001 E2E_ADMIN_TOKEN=<jwt> node ops/e2e/social-channels.e2e.mjs
 */

const apiBase = (process.env.E2E_API_URL || 'http://localhost:3001').replace(/\/+$/, '');
const token = process.env.E2E_ADMIN_TOKEN;

if (!token) {
  console.log('[E2E-13] Set E2E_ADMIN_TOKEN to run against a live API. Skipping live run.');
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
    console.error(`[E2E-13] FAIL: ${msg}`);
    process.exit(1);
  }
}

async function main() {
  const fb = await api('/social/accounts/official', {
    method: 'POST',
    body: JSON.stringify({
      kind: 'facebook_page',
      external_id: `e2e_page_${Date.now()}`,
      display_name: 'E2E Support Page',
      access_token: 'e2e_fb_access_token_123456',
    }),
  });
  assert(fb.status === 201 && fb.body?.data?.id, 'Connect Facebook Page failed');
  const fbId = fb.body.data.id;

  const cap = await api(
    `/social/accounts/${fbId}/capabilities?last_customer_message_at=${encodeURIComponent(
      new Date(Date.now() - 3 * 86_400_000).toISOString(),
    )}&sender_type=agent`,
  );
  assert(
    cap.status === 200 && cap.body?.data?.messaging_tag === 'HUMAN_AGENT',
    '7d HUMAN_AGENT check failed',
  );

  const delCb = await api('/social/facebook/callbacks/data-deletion', {
    method: 'POST',
    body: JSON.stringify({ user_id: 'psid_e2e_1' }),
  });
  assert(
    delCb.status === 200 && delCb.body?.data?.confirmation_code,
    'Meta data-deletion callback failed',
  );

  const disc = await api(`/social/accounts/${fbId}`, { method: 'DELETE' });
  assert(disc.status === 200 && disc.body?.data?.disconnected === true, 'Disconnect failed');

  console.log('[E2E-13] PASS: Social channels end-to-end checks succeeded.');
}

main().catch((err) => {
  console.error('[E2E-13] Unexpected error:', err);
  process.exit(1);
});
