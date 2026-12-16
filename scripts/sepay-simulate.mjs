#!/usr/bin/env node
/**
 * Local/staging SePay webhook simulator (S6.8 / T6.8.7, docs/19 §9).
 * Usage:
 *   npm run sepay:simulate -- --code KC7F3K9QXA --amount 299000
 *   npm run sepay:simulate -- --code KC7F3K9QXA --amount 299000 --url http://localhost:4000/api/v1/webhooks/sepay
 */
import { createHmac } from 'node:crypto';

function parseArgs(argv) {
  const result = {};
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg.startsWith('--')) {
      const key = arg.slice(2);
      const val = argv[i + 1];
      if (val && !val.startsWith('--')) {
        result[key] = val;
        i += 1;
      } else {
        result[key] = 'true';
      }
    }
  }
  return result;
}

const args = parseArgs(process.argv.slice(2));
const code = args.code;
const amount = Number(args.amount);

if (!code || !Number.isInteger(amount) || amount <= 0) {
  console.error(
    'Usage: npm run sepay:simulate -- --code KCXXXXXXXX --amount 299000 [--url http://localhost:4000/api/v1/webhooks/sepay] [--account 0123499999]',
  );
  process.exit(1);
}

const url =
  args.url ?? process.env.SEPAY_SIMULATE_URL ?? 'http://localhost:4000/api/v1/webhooks/sepay';
const apiKey = args.apikey ?? process.env.SEPAY_WEBHOOK_API_KEY ?? '';
const hmacSecret = args.secret ?? process.env.SEPAY_WEBHOOK_SECRET ?? '';
const accountNumber = args.account ?? process.env.SEPAY_ACCOUNT_NUMBER ?? '0123499999';
const bankCode = args.bank ?? process.env.SEPAY_BANK_CODE ?? 'Vietcombank';
const txId = args.id ? Number(args.id) : Math.floor(Date.now() / 100);
// The bank's timestamp is a local wall-clock value in Vietnam (UTC+7).
const transactionTime = new Date(Date.now() + 7 * 60 * 60 * 1000);

const payload = {
  id: txId,
  gateway: bankCode,
  transactionDate: transactionTime.toISOString().replace('T', ' ').slice(0, 19),
  accountNumber,
  subAccount: null,
  code,
  content: `CHUYEN KHOAN ${code} KCONNECT`,
  transferType: args.type === 'out' ? 'out' : 'in',
  transferAmount: amount,
  referenceCode: `FT${txId}`,
  description: `Simulated SePay transfer for ${code}`,
};

const rawBody = JSON.stringify(payload);
const headers = {
  'Content-Type': 'application/json',
  ...(apiKey ? { Authorization: `Apikey ${apiKey}` } : {}),
};

if (hmacSecret) {
  const ts = String(Math.floor(Date.now() / 1000));
  const sig = createHmac('sha256', hmacSecret).update(`${ts}.${rawBody}`).digest('hex');
  headers['X-SePay-Timestamp'] = ts;
  headers['X-SePay-Signature'] = sig;
}

const res = await fetch(url, {
  method: 'POST',
  headers,
  body: rawBody,
});

const text = await res.text();
console.log(`POST ${url} -> HTTP ${res.status}`);
console.log(text);
if (!res.ok) {
  process.exit(1);
}
