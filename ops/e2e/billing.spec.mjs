import { test } from '@playwright/test';
import { runBillingJourney } from './billing-journey.mjs';

test('E2E-09 Free signup, VietQR checkout, SePay simulator and Starter activation', async ({
  page,
}) => {
  test.skip(
    !process.env.SEPAY_SIMULATE_URL || !process.env.SEPAY_WEBHOOK_API_KEY,
    'Requires the isolated SePay simulator API and webhook key',
  );
  test.setTimeout(120_000);
  await runBillingJourney(page);
});
