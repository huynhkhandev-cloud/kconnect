import assert from 'node:assert/strict';
import { randomBytes, randomInt } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';

const execute = promisify(execFile);
const repo = fileURLToPath(new URL('../../', import.meta.url));

export async function signupFreeWorkspace(page) {
  const slug = 'billing-' + randomBytes(6).toString('hex');
  await page.goto('/signup');
  await page.locator('input[name=workspace_name]').fill(slug);
  await page.locator('input[name=full_name]').fill('Lan Phạm');
  await page.locator('input[name=email]').fill(slug + '@example.org');
  await page.locator('input[name=password]').fill(randomBytes(15).toString('hex') + 'Aa!2');
  const signup = page.waitForResponse(
    (response) =>
      response.url().endsWith('/api/auth/signup') && response.request().method() === 'POST',
  );
  await page.locator('form button[type=submit]').click();
  const response = await signup;
  assert.equal(response.status(), 201);
  const { data } = await response.json();
  await page.waitForURL('**/onboarding');
  return data.workspace;
}

export async function runBillingJourney(page) {
  const { slug } = await signupFreeWorkspace(page);
  await page.goto('/settings/billing');
  await page.getByText('Free', { exact: true }).first().waitFor();
  await page.getByLabel(/Tên công ty|Company name/).fill('Công ty Hoa Sen');
  await page.getByLabel(/Mã số thuế|Tax code/).fill('0101234567');
  const saved = page.waitForResponse(
    (response) =>
      response.url().endsWith('/billing/profile') && response.request().method() === 'PATCH',
  );
  await page.getByRole('button', { name: /Lưu thông tin|Save billing profile/ }).click();
  assert.ok((await saved).ok());
  await page.getByRole('button', { name: /Nâng cấp lên Starter|Upgrade to Starter/ }).click();
  const payment = await settleInvoice(page);
  await page.getByRole('button', { name: /Hủy vào cuối kỳ|Cancel at period end/ }).waitFor();
  await page.locator('section').first().getByText('Starter', { exact: true }).waitFor();
  return { ...payment, slug };
}

export async function settleInvoice(page) {
  await page.waitForURL('**/invoices/*/pay');
  const image = page.getByRole('img', { name: /VietQR/ });
  const qr = new URL(await image.getAttribute('src'));
  const code = qr.searchParams.get('des');
  const amount = qr.searchParams.get('amount');
  assert.match(code, /^KC[A-Z2-9]{8}$/);
  assert.ok(Number(amount) > 0);
  await page.getByRole('timer').waitFor();
  await page
    .getByRole('button', { name: /Sao chép Nội dung chuyển khoản|Copy Transfer content/ })
    .click();
  const id = String(Date.now() * 1000 + randomInt(1000));
  const started = Date.now();
  await execute(
    'npm',
    ['run', 'sepay:simulate', '--', '--code', code, '--amount', amount, '--id', id],
    {
      cwd: repo,
      timeout: 30_000,
    },
  );
  await page
    .getByRole('heading', { name: /Thanh toán thành công|Payment confirmed/ })
    .waitFor({ timeout: Math.max(1, 60_000 - (Date.now() - started)) });
  const elapsed = Date.now() - started;
  assert.ok(elapsed <= 60_000);
  assert.equal(await image.count(), 0);
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: /Tải PDF|Download PDF/ }).click();
  const receipt = await download;
  assert.match(receipt.suggestedFilename(), /\.pdf$/);
  assert.equal(await receipt.failure(), null);
  await page.getByRole('link', { name: /Trở về trang thanh toán|Back to Billing/ }).click();
  return { elapsed, receipt, code, reference: 'FT' + id };
}
