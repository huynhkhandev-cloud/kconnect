import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import type { BillingInterval, SubscriptionStatus } from '@kconnect/shared';

/** 32-character unambiguous alphabet excluding 0/O/1/I per docs/19 §3 (32^8 ≈ 10^12 codes). */
export const PAYMENT_CODE_ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
export const PAYMENT_CODE_RANDOM_LENGTH = 8;
export const WEBHOOK_REPLAY_WINDOW_MS = 5 * 60 * 1000; // 5 minutes
export const LATE_PAYMENT_MAX_DAYS = 30;

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Rounds an amount up to the nearest 1,000 VND integer (docs/18 §4 upgrade proration).
 */
export function roundUpToThousandVnd(amount: number): number {
  if (!Number.isFinite(amount) || amount <= 0) {
    return 0;
  }
  return Math.ceil(amount / 1000) * 1000;
}

/**
 * Calendar-agnostic period extension from `start` by `month` (+1 calendar month UTC) or `year` (+1 year UTC).
 */
export function addBillingInterval(start: Date, interval: BillingInterval): Date {
  const next = new Date(start.getTime());
  if (interval === 'year') {
    next.setUTCFullYear(next.getUTCFullYear() + 1);
  } else {
    next.setUTCMonth(next.getUTCMonth() + 1);
  }
  return next;
}

export function computeGraceEndDate(periodEnd: Date, graceDays: number): Date {
  return new Date(periodEnd.getTime() + Math.max(1, graceDays) * DAY_MS);
}

export interface ProrationInput {
  oldPriceAmount: number;
  newPriceAmount: number;
  periodStart: Date;
  periodEnd: Date;
  now: Date;
}

export interface ProrationResult {
  periodDays: number;
  unusedDays: number;
  creditVnd: number;
  chargeVnd: number;
  amountDueVnd: number;
}

/**
 * Upgrade proration formula per docs/18 §4:
 *   credit = unused_days / period_days * old_price
 *   charge = new_price
 *   amount_due = max(0, charge - credit) rounded UP to 1,000 VND
 */
export function computeUpgradeProration(input: ProrationInput): ProrationResult {
  const periodMs = Math.max(DAY_MS, input.periodEnd.getTime() - input.periodStart.getTime());
  const remainingMs = Math.max(0, input.periodEnd.getTime() - input.now.getTime());
  const periodDays = Math.max(1, Math.round(periodMs / DAY_MS));
  const unusedDays = Math.min(periodDays, Math.max(0, remainingMs / DAY_MS));
  const rawCredit = (unusedDays / periodDays) * Math.max(0, input.oldPriceAmount);
  const creditVnd = Math.floor(rawCredit);
  const chargeVnd = Math.max(0, Math.trunc(input.newPriceAmount));
  const rawDue = Math.max(0, chargeVnd - rawCredit);
  const amountDueVnd = roundUpToThousandVnd(rawDue);

  return {
    periodDays,
    unusedDays: Number(unusedDays.toFixed(4)),
    creditVnd,
    chargeVnd,
    amountDueVnd,
  };
}

/**
 * Computes renewal period start/end: extends from `max(now, currentPeriodEnd)` by interval (docs/18 §4).
 */
export function computeRenewalPeriod(
  currentPeriodEnd: Date | null,
  interval: BillingInterval,
  now: Date,
): { periodStart: Date; periodEnd: Date } {
  const anchor =
    currentPeriodEnd && currentPeriodEnd.getTime() > now.getTime() ? currentPeriodEnd : now;
  return {
    periodStart: new Date(anchor.getTime()),
    periodEnd: addBillingInterval(anchor, interval),
  };
}

/**
 * Generates a CSPRNG payment code: `{prefix}` + 8 chars from 32-char alphabet (exact power-of-2 mask, zero bias).
 */
export function generatePaymentCode(prefix = 'KC'): string {
  const cleanPrefix =
    prefix
      .trim()
      .toUpperCase()
      .replace(/[^A-Z0-9]/g, '') || 'KC';
  const bytes = randomBytes(PAYMENT_CODE_RANDOM_LENGTH);
  let suffix = '';
  for (let i = 0; i < PAYMENT_CODE_RANDOM_LENGTH; i += 1) {
    const byte = bytes[i] ?? 0;
    suffix += PAYMENT_CODE_ALPHABET[byte & 31];
  }
  return `${cleanPrefix}${suffix}`;
}

/**
 * Normalizes bank transfer content for substring payment-code matching (docs/19 §3):
 * strips Vietnamese diacritics (including đ/Đ), converts to uppercase, removes spaces, hyphens, dots and punctuation.
 */
export function normalizeTransferContent(raw: string): string {
  return raw
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '');
}

/**
 * Extracts a KConnect payment code from SePay's `code` field or normalized bank transfer `content`.
 */
export function extractPaymentCode(
  codeField: string | null | undefined,
  content: string,
  prefix = 'KC',
): string | null {
  const cleanPrefix =
    prefix
      .trim()
      .toUpperCase()
      .replace(/[^A-Z0-9]/g, '') || 'KC';
  const pattern = new RegExp(`${cleanPrefix}[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{8}`);

  if (codeField && codeField.trim().length > 0) {
    const normalizedCode = normalizeTransferContent(codeField);
    const fromCode = pattern.exec(normalizedCode);
    if (fromCode) {
      return fromCode[0];
    }
  }

  const normalizedContent = normalizeTransferContent(content);
  const fromContent = pattern.exec(normalizedContent);
  return fromContent ? fromContent[0] : null;
}

/**
 * Builds the official SePay VietQR image URL server-side (verified against docs.sepay.vn).
 */
export function buildVietQrUrl(params: {
  baseUrl?: string;
  accountNumber: string;
  bankCode: string;
  amount: number;
  paymentCode: string;
  template?: 'compact' | 'qronly' | 'print';
}): string {
  const base = (params.baseUrl ?? 'https://qr.sepay.vn/img').replace(/\/+$/, '');
  const url = new URL(base);
  url.searchParams.set('acc', params.accountNumber.trim());
  url.searchParams.set('bank', params.bankCode.trim());
  if (params.amount > 0) {
    url.searchParams.set('amount', String(Math.trunc(params.amount)));
  }
  url.searchParams.set('des', params.paymentCode.trim());
  if (params.template) {
    url.searchParams.set('template', params.template);
  }
  return url.toString();
}

export function timingSafeStringEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.byteLength !== bufB.byteLength) {
    return false;
  }
  return timingSafeEqual(bufA, bufB);
}

/**
 * Verifies SePay webhook `Authorization: Apikey <key>` and optional HMAC signature + 5-min replay window (docs/19 §5.1).
 */
export function verifySepayWebhookAuth(params: {
  authHeader: string | undefined;
  expectedApiKey: string | undefined;
  previousApiKey?: string;
  previousKeyExpiresAt?: string;
  signatureHeader?: string | undefined;
  timestampHeader?: string | undefined;
  hmacSecret?: string | undefined;
  rawBody?: string;
  nowMs?: number;
}): { ok: boolean; reason?: string } {
  if (!params.expectedApiKey) {
    return { ok: false, reason: 'webhook_api_key_not_configured' };
  }

  const header = params.authHeader?.trim() ?? '';
  if (!header.toLowerCase().startsWith('apikey ')) {
    return { ok: false, reason: 'missing_apikey_header' };
  }
  const providedKey = header.slice(7).trim();
  const nowMs = params.nowMs ?? Date.now();
  const currentMatches = timingSafeStringEqual(providedKey, params.expectedApiKey);
  const previousMatches =
    params.previousApiKey &&
    params.previousKeyExpiresAt &&
    nowMs < Date.parse(params.previousKeyExpiresAt) &&
    timingSafeStringEqual(providedKey, params.previousApiKey);
  if (!currentMatches && !previousMatches) {
    return { ok: false, reason: 'invalid_apikey' };
  }

  if (params.hmacSecret) {
    const sig = params.signatureHeader?.trim();
    const tsRaw = params.timestampHeader?.trim();
    if (!sig || !tsRaw) {
      return { ok: false, reason: 'missing_hmac_headers' };
    }
    const tsNum = Number(tsRaw);
    if (!Number.isFinite(tsNum)) {
      return { ok: false, reason: 'invalid_hmac_timestamp' };
    }
    const tsMs = tsNum > 1e12 ? tsNum : tsNum * 1000;
    if (Math.abs(nowMs - tsMs) > WEBHOOK_REPLAY_WINDOW_MS) {
      return { ok: false, reason: 'replayed_timestamp' };
    }
    const expectedHmac = createHmac('sha256', params.hmacSecret)
      .update(`${tsRaw}.${params.rawBody ?? ''}`)
      .digest('hex');
    const normalizedSig = sig.startsWith('sha256=') ? sig.slice(7) : sig;
    if (!timingSafeStringEqual(normalizedSig.toLowerCase(), expectedHmac.toLowerCase())) {
      return { ok: false, reason: 'invalid_hmac_signature' };
    }
  }

  return { ok: true };
}

/**
 * Masks bank account numbers (>= 8 consecutive digits) in transfer content for privacy in admin UI (docs/19 §4, §10).
 */
export function maskPayerAccountNumbers(content: string): string {
  return content.replace(/\b(\d{2})\d{4,}(\d{2})\b/g, '$1******$2');
}

const VALID_SUBSCRIPTION_TRANSITIONS: Record<SubscriptionStatus, readonly SubscriptionStatus[]> = {
  active: ['active', 'trialing', 'past_due', 'suspended'],
  trialing: ['active', 'suspended'],
  past_due: ['active', 'suspended'],
  suspended: ['active'],
};

export function canTransitionSubscriptionStatus(
  from: SubscriptionStatus,
  to: SubscriptionStatus,
): boolean {
  return VALID_SUBSCRIPTION_TRANSITIONS[from].includes(to);
}

/**
 * Dunning schedule offsets relative to `current_period_end`: D-7, D-3, D-1, D+1, D+3, D+7 (docs/18 §4).
 */
export const DUNNING_SCHEDULE_OFFSETS_DAYS = [-7, -3, -1, 1, 3, 7] as const;

export function computeDunningStepForDate(periodEnd: Date, now: Date): number {
  const diffDays = (now.getTime() - periodEnd.getTime()) / DAY_MS;
  let step = 0;
  for (let i = 0; i < DUNNING_SCHEDULE_OFFSETS_DAYS.length; i += 1) {
    if (diffDays >= DUNNING_SCHEDULE_OFFSETS_DAYS[i]!) {
      step = i + 1;
    }
  }
  return step;
}
