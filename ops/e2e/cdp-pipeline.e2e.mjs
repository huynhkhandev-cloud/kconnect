#!/usr/bin/env node
/**
 * E2E-14: CDP Dynamic Schema, Medallion Import, AI Repair & Segments (EPIC-9)
 *
 * Usage:
 *   E2E_API_URL=http://localhost:3001 E2E_ADMIN_TOKEN=<jwt> node ops/e2e/cdp-pipeline.e2e.mjs
 */

const apiBase = (process.env.E2E_API_URL || 'http://localhost:3001').replace(/\/+$/, '');
const token = process.env.E2E_ADMIN_TOKEN;

if (!token) {
  console.log('[E2E-14] Set E2E_ADMIN_TOKEN to run against a live API. Skipping live run.');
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
    console.error(`[E2E-14] FAIL: ${msg}`);
    process.exit(1);
  }
}

async function main() {
  const csv = 'Họ tên,SĐT,Email\nNguyễn Văn An,0901234567,an@acme.vn\n';
  const imp = await api('/cdp/imports', {
    method: 'POST',
    body: JSON.stringify({ filename: 'e2e14.csv', csv_text: csv }),
  });
  assert(imp.status === 201 && imp.body?.data?.batch?.id, 'Upload Bronze CSV failed');
  const batchId = imp.body.data.batch.id;

  const dry = await api(`/cdp/imports/${batchId}/dry-run`, { method: 'POST' });
  assert(dry.status === 200, 'Dry-run failed');

  const run = await api(`/cdp/imports/${batchId}/run`, { method: 'POST' });
  assert(run.status === 200 && run.body?.data?.status === 'completed', 'Pipeline run failed');

  const rb = await api(`/cdp/imports/${batchId}/rollback`, { method: 'POST' });
  assert(rb.status === 200 && rb.body?.data?.rolled_back === true, 'Rollback failed');

  console.log('[E2E-14] PASS: CDP Medallion pipeline checks succeeded.');
}

main().catch((err) => {
  console.error('[E2E-14] Unexpected error:', err);
  process.exit(1);
});
