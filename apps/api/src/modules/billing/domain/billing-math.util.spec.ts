import { createHmac, randomBytes } from 'node:crypto';
import {
  addBillingInterval,
  buildVietQrUrl,
  canTransitionSubscriptionStatus,
  computeDunningStepForDate,
  computeGraceEndDate,
  computeRenewalPeriod,
  computeUpgradeProration,
  extractPaymentCode,
  generatePaymentCode,
  maskPayerAccountNumbers,
  normalizeTransferContent,
  PAYMENT_CODE_ALPHABET,
  roundUpToThousandVnd,
  verifySepayWebhookAuth,
} from './billing-math.util';

describe('S6.7 & S6.8 billing-math.util golden pure domain tests', () => {
  it('rounds upgrade proration up to 1,000 VND and computes period extensions & grace dates', () => {
    expect(roundUpToThousandVnd(0)).toBe(0);
    expect(roundUpToThousandVnd(1)).toBe(1000);
    expect(roundUpToThousandVnd(149_001)).toBe(150_000);
    expect(roundUpToThousandVnd(299_000)).toBe(299_000);

    // Halfway through 30-day Starter (299,000) upgrading to Business (899,000)
    // credit = 15/30 * 299,000 = 149,500 -> charge 899,000 - 149,500 = 749,500 -> rounded UP to 750,000
    const proration = computeUpgradeProration({
      oldPriceAmount: 299_000,
      newPriceAmount: 899_000,
      periodStart: new Date('2026-12-01T00:00:00Z'),
      periodEnd: new Date('2026-12-31T00:00:00Z'),
      now: new Date('2026-12-16T00:00:00Z'),
    });
    expect(proration.creditVnd).toBe(149_500);
    expect(proration.amountDueVnd).toBe(750_000);

    // Renewal extends from max(now, currentPeriodEnd)
    const earlyRenewal = computeRenewalPeriod(
      new Date('2027-01-10T00:00:00Z'),
      'month',
      new Date('2027-01-03T00:00:00Z'),
    );
    expect(earlyRenewal.periodStart.toISOString()).toBe('2027-01-10T00:00:00.000Z');
    expect(earlyRenewal.periodEnd.toISOString()).toBe('2027-02-10T00:00:00.000Z');

    const lapsedRenewal = computeRenewalPeriod(
      new Date('2027-01-01T00:00:00Z'),
      'year',
      new Date('2027-01-15T00:00:00Z'),
    );
    expect(lapsedRenewal.periodStart.toISOString()).toBe('2027-01-15T00:00:00.000Z');
    expect(lapsedRenewal.periodEnd.toISOString()).toBe('2028-01-15T00:00:00.000Z');

    expect(addBillingInterval(new Date('2026-12-15T00:00:00Z'), 'month').toISOString()).toBe(
      '2027-01-15T00:00:00.000Z',
    );
    expect(computeGraceEndDate(new Date('2027-01-01T00:00:00Z'), 7).toISOString()).toBe(
      '2027-01-08T00:00:00.000Z',
    );
  });

  it('generates unambiguous CSPRNG payment codes, normalizes Vietnamese bank content, and builds VietQR URL', () => {
    const seen = new Set<string>();
    for (let i = 0; i < 50; i += 1) {
      const code = generatePaymentCode('KC');
      expect(code).toMatch(/^KC[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{8}$/);
      for (const ch of code.slice(2)) {
        expect(PAYMENT_CODE_ALPHABET).toContain(ch);
      }
      seen.add(code);
    }
    expect(seen.size).toBe(50);

    expect(normalizeTransferContent('Chuyển khoản đ-KC 7f3k-9q.xa cảm ơn')).toBe(
      'CHUYENKHOANDKC7F3K9QXACAMON',
    );
    expect(extractPaymentCode(null, 'thanh toan goi kc-7f3k-9qxa VCB')).toBe('KC7F3K9QXA');
    expect(extractPaymentCode('KC7F3K9QXA', 'no code here')).toBe('KC7F3K9QXA');
    expect(extractPaymentCode(null, 'unrelated transfer')).toBeNull();

    const qr = buildVietQrUrl({
      accountNumber: '0123499999',
      bankCode: 'Vietcombank',
      amount: 299_000,
      paymentCode: 'KC7F3K9QXA',
      template: 'compact',
    });
    expect(qr).toBe(
      'https://qr.sepay.vn/img?acc=0123499999&bank=Vietcombank&amount=299000&des=KC7F3K9QXA&template=compact',
    );
  });

  it('verifies SePay Apikey + optional HMAC + 5-min replay window, masks account numbers & checks state machine', () => {
    const apiKey = randomBytes(24).toString('hex');
    const hmacSecret = randomBytes(24).toString('hex');
    const rawBody = JSON.stringify({ id: 1001, transferAmount: 299000 });
    const nowSec = Math.floor(Date.now() / 1000);
    const validSig = createHmac('sha256', hmacSecret).update(`${nowSec}.${rawBody}`).digest('hex');

    expect(
      verifySepayWebhookAuth({
        authHeader: `Apikey ${apiKey}`,
        expectedApiKey: apiKey,
        signatureHeader: validSig,
        timestampHeader: String(nowSec),
        hmacSecret,
        rawBody,
        nowMs: nowSec * 1000,
      }).ok,
    ).toBe(true);

    const rotating = {
      expectedApiKey: randomBytes(24).toString('hex'),
      previousApiKey: apiKey,
      previousKeyExpiresAt: new Date(nowSec * 1000 + 1000).toISOString(),
      authHeader: 'Apikey ' + apiKey,
      timestampHeader: String(nowSec),
      signatureHeader: validSig,
      hmacSecret,
      rawBody,
      nowMs: nowSec * 1000,
    };
    expect(verifySepayWebhookAuth(rotating).ok).toBe(true);
    expect(verifySepayWebhookAuth({ ...rotating, signatureHeader: 'bad' }).ok).toBe(false);
    expect(verifySepayWebhookAuth({ ...rotating, previousKeyExpiresAt: undefined }).ok).toBe(false);
    expect(verifySepayWebhookAuth({ ...rotating, nowMs: rotating.nowMs + 1000 }).ok).toBe(false);
    expect(
      verifySepayWebhookAuth({
        ...rotating,
        authHeader: 'Apikey ' + rotating.expectedApiKey,
        nowMs: rotating.nowMs + 1000,
      }).ok,
    ).toBe(true);

    // Wrong API key
    expect(
      verifySepayWebhookAuth({
        authHeader: 'Apikey wrong-key',
        expectedApiKey: apiKey,
      }),
    ).toEqual({ ok: false, reason: 'invalid_apikey' });

    // Replayed timestamp (> 5 minutes old)
    const staleSec = nowSec - 400;
    const staleSig = createHmac('sha256', hmacSecret)
      .update(`${staleSec}.${rawBody}`)
      .digest('hex');
    expect(
      verifySepayWebhookAuth({
        authHeader: `Apikey ${apiKey}`,
        expectedApiKey: apiKey,
        signatureHeader: staleSig,
        timestampHeader: String(staleSec),
        hmacSecret,
        rawBody,
        nowMs: nowSec * 1000,
      }),
    ).toEqual({ ok: false, reason: 'replayed_timestamp' });

    expect(maskPayerAccountNumbers('NGUYEN VAN A 19034567890123 KC7F3K9QXA')).toBe(
      'NGUYEN VAN A 19******23 KC7F3K9QXA',
    );

    expect(canTransitionSubscriptionStatus('active', 'past_due')).toBe(true);
    expect(canTransitionSubscriptionStatus('suspended', 'past_due')).toBe(false);
    expect(
      computeDunningStepForDate(new Date('2027-01-10T00:00:00Z'), new Date('2027-01-13T00:00:00Z')),
    ).toBe(5); // D+3 is step 5
  });
});
