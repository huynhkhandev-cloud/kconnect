import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { runBillingJourney, settleInvoice, signupFreeWorkspace } from './billing-journey.mjs';
import { startSaasFixture } from './saas-fixture.mjs';

let fixture;
test.beforeAll(async () => {
  fixture = await startSaasFixture();
});
test.afterAll(async () => {
  await fixture?.close();
});

test.beforeEach(async ({ page }) => {
  // The simulator reads the QR URL from the checkout page. No bank request is needed.
  await page.route('https://qr.sepay.vn/**', (route) =>
    route.fulfill({
      contentType: 'image/gif',
      body: Buffer.from('R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==', 'base64'),
    }),
  );
});

test('E2E-09 Free signup, simulated payment and Starter activation', async ({ page }) => {
  await runBillingJourney(page);
});

test('E2E-10 exhausted monthly quota links to a paid ticket top-up', async ({ page }) => {
  const workspace = await signupFreeWorkspace(page);
  const { entitlements } = fixture;
  const consume = (amount) =>
    entitlements.consume('tickets', amount, {
      workspaceId: workspace.id,
      idempotencyKey: randomUUID(),
      refType: 'ticket',
      refId: workspace.id,
    });
  const current = await entitlements.usage(workspace.id);
  const tickets = current.meters.find((meter) => meter.bucket_key === 'tickets');
  expect(tickets.granted).toBeGreaterThan(0);
  await consume(tickets.granted - tickets.used);
  await expect(consume(1)).rejects.toMatchObject({ code: 'quota_exceeded' });

  await page.goto('/inbox');
  const prompt = page.getByRole('status').filter({ hasText: '100%' });
  await prompt.getByRole('link', { name: /Xem thanh toán|View billing/ }).click();
  await page.waitForURL('**/settings/billing');
  const pack = page.getByRole('article').filter({ hasText: /1[.,]?000 (ticket|phiếu)/i });
  await pack.getByRole('button', { name: /Mua thêm|Buy top-up/ }).click();
  await settleInvoice(page);
  const total = tickets.granted + 1000;
  await expect(page.getByText(tickets.granted + ' / ' + total, { exact: true })).toBeVisible();
  await expect(prompt).toHaveCount(0);
  await expect(consume(1)).resolves.toMatchObject({
    consumed: true,
    granted: total,
    used: tickets.granted + 1,
  });
  expect((await entitlements.get(workspace.id)).planCode).toBe('free');
});

test('E2E-11 owner sees the staff session and read in the workspace audit log', async ({
  page,
  browser,
  baseURL,
}) => {
  const workspace = await signupFreeWorkspace(page);
  const staff = await fixture.createStaff();
  const reason = 'Review channel setup for ' + workspace.slug;
  const staffContext = await browser.newContext({ baseURL });
  try {
    const support = await staffContext.newPage();
    const path = '/admin/workspaces/' + workspace.id;
    await support.goto('/admin');
    await support.locator('input[name=email]').fill(staff.email);
    await support.locator('input[name=password]').fill(staff.password);
    await support.locator('form button[type=submit]').click();
    const code = support.locator('input[autocomplete=one-time-code]');
    await code.waitFor();
    await code.fill(staff.totp());
    await support.locator('form button[type=submit]').click();
    await support.waitForURL('**/admin/**');
    await support.goto(path);
    await support.getByRole('button', { name: /Vào chế độ hỗ trợ|Enter support mode/ }).click();
    await support.locator('input[name=reason]').fill(reason);
    await support.getByRole('button', { name: /Bắt đầu hỗ trợ|Start support session/ }).click();
    await expect(support.getByRole('timer')).toBeVisible();
    await support.getByRole('button', { name: /^(Kênh|Channels)$/ }).click();
    await expect(support.getByText(workspace.name + ' Live Chat', { exact: true })).toBeVisible();
    await support.getByRole('button', { name: /^(Thoát|Exit)$/ }).click();
    await expect(support.getByRole('timer')).toHaveCount(0);
  } finally {
    await staffContext.close();
  }
  await page.goto('/settings/audit');
  await page.getByRole('button', { name: 'KConnect Support', exact: true }).click();
  const rows = page
    .getByRole('row')
    .filter({ hasText: reason })
    .filter({ hasText: staff.id.slice(-6) });
  for (const action of [
    /Bắt đầu hỗ trợ|Support started/,
    /Xem dữ liệu|Viewed data/,
    /Kết thúc hỗ trợ|Support ended/,
  ]) {
    await expect(rows.filter({ hasText: action }).first()).toBeVisible();
  }
});
