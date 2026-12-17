import { createHmac, randomBytes } from 'node:crypto';
import { Logger, type INestApplication } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { getConnectionToken } from '@nestjs/mongoose';
import { Test } from '@nestjs/testing';
import { Types, type Connection } from 'mongoose';
import { io } from 'socket.io-client';
import request from 'supertest';
import { up as runBillingCatalogSeedMigration } from '../../../../migrations/202612150016-billing-catalog-seed.migration';
import {
  startTestMongoReplSet,
  type TestMongoContext,
} from '../../../../test/helpers/mongo-replset.util';
import { AppModule } from '../../../app.module';
import { configureApplication } from '../../../bootstrap.util';
import { DOMAIN_EVENTS } from '../../../common/events/domain-events.constants';
import { MetricsService } from '../../../common/observability/metrics.service';
import { MAIL_PORT } from '../../../common/mail/mail.port';
import { AuthService } from '../../auth';
import { USER_REPOSITORY, type UserRepository } from '../../users';
import {
  WORKSPACE_REPOSITORY,
  WorkspacesService,
  type WorkspaceRepository,
} from '../../workspaces';
import { EntitlementService } from '../application/entitlement.service';
import { SepayPaymentService } from '../application/sepay-payment.service';
import {
  SubscriptionBillingService,
  type InvoicePaymentDetails,
} from '../application/subscription-billing.service';
import {
  BILLING_CATALOG_REPOSITORY,
  USAGE_BUCKET_REPOSITORY,
  type BillingCatalogRepository,
  type UsageBucketRepository,
} from '../domain/billing.repository';
import {
  INVOICING_REPOSITORY,
  SEPAY_API_CLIENT_PORT,
  type InvoicingRepository,
  type SepayApiClientPort,
} from '../domain/invoicing.repository';

interface ApiSuccess<T> {
  success: true;
  data: T;
  error: null;
  meta: { request_id: string };
}

interface ApiFailure {
  success: false;
  data: null;
  error: {
    code: string;
    message: string;
    details?: Record<string, unknown>;
  };
}

describe('S6.7 & S6.8 Subscriptions lifecycle, invoicing & SePay VietQR payments (T-PAY-01..09)', () => {
  jest.setTimeout(30_000);

  let mongoCtx: TestMongoContext;
  let app: INestApplication;
  let connection: Connection;
  let billingService: SubscriptionBillingService;
  let sepayService: SepayPaymentService;
  let entitlementService: EntitlementService;
  let catalogRepo: BillingCatalogRepository;
  let invoicingRepo: InvoicingRepository;
  let bucketRepo: UsageBucketRepository;
  let workspaceRepo: WorkspaceRepository;
  let workspacesService: WorkspacesService;
  let userRepo: UserRepository;
  let authService: AuthService;

  const webhookApiKey = randomBytes(24).toString('hex');
  const webhookHmacSecret = randomBytes(24).toString('hex');
  const receivingAccount = '0123499999';
  const pollerMock: jest.Mocked<SepayApiClientPort> = {
    fetchTransactions: jest.fn().mockResolvedValue([]),
  };

  const httpServer = () => app.getHttpServer() as Parameters<typeof request>[0];

  function signWebhook(bodyObj: Record<string, unknown>, timestampOverrideSec?: number) {
    const raw = JSON.stringify(bodyObj);
    const ts = String(timestampOverrideSec ?? Math.floor(Date.now() / 1000));
    const sig = createHmac('sha256', webhookHmacSecret).update(`${ts}.${raw}`).digest('hex');
    return { raw, ts, sig };
  }

  function postSignedWebhook(
    bodyObj: Record<string, unknown>,
    opts?: { apiKey?: string; ts?: number },
  ) {
    const { ts, sig } = signWebhook(bodyObj, opts?.ts);
    return request(httpServer())
      .post('/api/v1/webhooks/sepay')
      .set('Authorization', `Apikey ${opts?.apiKey ?? webhookApiKey}`)
      .set('X-SePay-Timestamp', ts)
      .set('X-SePay-Signature', sig)
      .send(bodyObj);
  }

  async function createOwnerWorkspace(slug: string) {
    const user = await userRepo.create({
      email: `${slug}-${randomBytes(3).toString('hex')}@acme.test`,
      fullName: `Owner ${slug}`,
      role: 'admin',
      status: 'active',
      passwordHash: '$argon2id$v=19$m=65536,t=3,p=1$fakehash$fakehash',
      locale: 'en',
      timeZone: 'UTC',
      emailVerifiedAt: new Date(),
    });
    const { workspace } = await workspacesService.createWorkspaceWithOwner({
      name: `WS ${slug}`,
      slug,
      ownerUserId: user.id,
      locale: 'en',
      timeZone: 'UTC',
    });
    await entitlementService.ensureFreeSubscriptionForWorkspace(workspace.id);
    const issued = await authService.issueSessionForUser(user, {}, workspace.id);
    return { user, workspace, token: issued.accessToken };
  }

  const scrapeToken = randomBytes(32).toString('hex');
  beforeAll(async () => {
    process.env.METRICS_BEARER_TOKEN = scrapeToken;
    mongoCtx = await startTestMongoReplSet();
    process.env.MONGODB_URI = mongoCtx.uri;
    process.env.MONGODB_DB_NAME = mongoCtx.dbName;
    process.env.JWT_ACCESS_SECRET = randomBytes(32).toString('hex');
    process.env.APP_ENCRYPTION_KEY = randomBytes(32).toString('base64');
    process.env.FEATURE_MULTI_TENANT = 'true';
    process.env.ENABLE_SCHEDULED_JOBS = 'false';
    process.env.SEPAY_ENABLED = 'true';
    process.env.SEPAY_BANK_CODE = 'Vietcombank';
    process.env.SEPAY_ACCOUNT_NUMBER = receivingAccount;
    process.env.SEPAY_ACCOUNT_NAME = 'KCONNECT JSC';
    process.env.SEPAY_WEBHOOK_API_KEY = webhookApiKey;
    process.env.SEPAY_WEBHOOK_SECRET = webhookHmacSecret;
    process.env.NODE_ENV = 'test';

    const mod = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(MAIL_PORT)
      .useValue({ send: jest.fn().mockResolvedValue({ messageId: 'mock-mail' }) })
      .overrideProvider(SEPAY_API_CLIENT_PORT)
      .useValue(pollerMock)
      .compile();

    app = mod.createNestApplication();
    configureApplication(app);
    await app.listen(0, '127.0.0.1');

    connection = app.get<Connection>(getConnectionToken());
    await connection.asPromise();
    billingService = app.get(SubscriptionBillingService);
    sepayService = app.get(SepayPaymentService);
    entitlementService = app.get(EntitlementService);
    catalogRepo = app.get(BILLING_CATALOG_REPOSITORY);
    invoicingRepo = app.get(INVOICING_REPOSITORY);
    bucketRepo = app.get(USAGE_BUCKET_REPOSITORY);
    workspaceRepo = app.get(WORKSPACE_REPOSITORY);
    workspacesService = app.get(WorkspacesService);
    userRepo = app.get(USER_REPOSITORY);
    authService = app.get(AuthService);

    await runBillingCatalogSeedMigration(
      connection.db as unknown as Parameters<typeof runBillingCatalogSeedMigration>[0],
    );
  });

  afterAll(async () => {
    billingService?.resetClock();
    entitlementService?.resetClock();
    delete process.env.FEATURE_MULTI_TENANT;
    delete process.env.METRICS_BEARER_TOKEN;
    delete process.env.SEPAY_WEBHOOK_API_KEY;
    delete process.env.SEPAY_WEBHOOK_SECRET;
    await app?.close();
    await mongoCtx?.cleanup();
  });

  it('rejects client-assigned workspace and plan fields without changing either subscription', async () => {
    const owner = await createOwnerWorkspace('check-fields');
    const other = await createOwnerWorkspace('check-target');
    const auth = 'Bearer ' + owner.token;
    const before = await catalogRepo.findSubscriptionByWorkspaceId(owner.workspace.id);
    for (const fields of [
      { workspace_id: other.workspace.id },
      { plan_id: new Types.ObjectId().toHexString() },
      { plan_code: 'starter' },
      { credit_balance: 500000 },
      { subscription_id: new Types.ObjectId().toHexString() },
    ]) {
      await request(httpServer())
        .patch('/api/v1/workspaces/current')
        .set('Authorization', auth)
        .send({ name: 'Blocked rename', ...fields })
        .expect(400);
    }
    await request(httpServer())
      .post('/api/v1/billing/checkout')
      .set('Authorization', auth)
      .send({ plan_code: 'starter', workspace_id: other.workspace.id })
      .expect(400);
    expect(await catalogRepo.findSubscriptionByWorkspaceId(owner.workspace.id)).toEqual(before);
    for (const ws of [owner, other]) {
      expect((await entitlementService.get(ws.workspace.id)).planCode).toBe('free');
      const invoices = await request(httpServer())
        .get('/api/v1/billing/invoices')
        .set('Authorization', 'Bearer ' + ws.token)
        .expect(200);
      expect(invoices.body).toMatchObject({ data: [] });
    }
  });

  it('T-PAY-01 & T-PAY-02: enforces webhook auth/HMAC/replay and handles 10x concurrent duplicate deliveries idempotently', async () => {
    const owner = await createOwnerWorkspace('sepay-idempotent');

    // Checkout Starter monthly (299,000 VND)
    const checkoutRes = await request(httpServer())
      .post('/api/v1/billing/checkout')
      .set('Authorization', `Bearer ${owner.token}`)
      .send({ plan_code: 'starter', interval: 'month' })
      .expect(201);

    const details = (checkoutRes.body as ApiSuccess<InvoicePaymentDetails>).data;
    expect(details.invoice.total).toBe(299_000);
    expect(details.invoice.payment_code).toMatch(/^KC[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{8}$/);
    expect(details.qr_url).toContain('https://qr.sepay.vn/img?');
    expect(details.qr_url).toContain(`amount=299000`);
    expect(details.qr_url).toContain(`des=${details.invoice.payment_code}`);

    const webhookBody = {
      id: 900_001,
      gateway: 'Vietcombank',
      transactionDate: '2026-12-15 10:00:00',
      accountNumber: receivingAccount,
      code: details.invoice.payment_code,
      content: `CHUYEN KHOAN ${details.invoice.payment_code}`,
      referenceCode: 'FT900001',
      transferType: 'in',
      transferAmount: 299_000,
    };

    // T-PAY-01: Missing key -> 401; wrong key -> 401; stale timestamp (>5m) -> 401
    await request(httpServer()).post('/api/v1/webhooks/sepay').send(webhookBody).expect(401);
    await postSignedWebhook(webhookBody, { apiKey: 'invalid-key' }).expect(401);
    await postSignedWebhook(webhookBody, {
      ts: Math.floor(Date.now() / 1000) - 600,
    }).expect(401);

    const signed = signWebhook(webhookBody);
    await request(httpServer())
      .post('/api/v1/webhooks/sepay')
      .set('Authorization', 'Apikey ' + webhookApiKey)
      .set('X-SePay-Timestamp', signed.ts)
      .set('X-SePay-Signature', signed.sig)
      .send({ ...webhookBody, transferAmount: 100 })
      .expect(401);
    await postSignedWebhook(webhookBody, { ts: Math.floor(Date.now() / 1000) + 600 }).expect(401);
    expect(await invoicingRepo.listPaymentsByInvoice(details.invoice.id)).toEqual([]);
    expect((await entitlementService.get(owner.workspace.id)).planCode).toBe('free');

    const scrape = await request(httpServer())
      .get('/api/v1/metrics')
      .set('Authorization', 'Bearer ' + scrapeToken)
      .expect(200);
    expect(scrape.text).toContain('kconnect_billing_events_total{event="webhook_unauthorized"} 5');
    expect(scrape.text).not.toContain(details.invoice.payment_code);
    expect(app.get(MetricsService).renderPrometheus()).not.toContain(
      'kconnect_billing_events_total',
    );

    // T-PAY-02: Same sepay_id posted 10x concurrently -> all 200 {"success":true}, exactly 1 payment!
    const results = await Promise.all(
      Array.from({ length: 10 }, () => postSignedWebhook(webhookBody)),
    );
    for (const res of results) {
      expect(res.status).toBe(200);
      expect(res.body).toEqual({ success: true });
    }

    const payments = await invoicingRepo.listPaymentsByInvoice(details.invoice.id);
    expect(payments).toHaveLength(1);
    expect(payments[0]?.amount).toBe(299_000);

    const statusRes = await request(httpServer())
      .get(`/api/v1/billing/invoices/${details.invoice.id}/status`)
      .set('Authorization', `Bearer ${owner.token}`)
      .expect(200);
    expect((statusRes.body as ApiSuccess<{ status: string }>).data.status).toBe('paid');

    const receipt = await request(httpServer())
      .get(`/api/v1/billing/invoices/${details.invoice.id}`)
      .set('Authorization', `Bearer ${owner.token}`)
      .expect(200);
    const paidDetails = (receipt.body as ApiSuccess<InvoicePaymentDetails>).data;
    expect(paidDetails.payment_references).toEqual(['FT900001']);

    const another = await createOwnerWorkspace('other-receipts');
    await request(httpServer())
      .get(`/api/v1/billing/invoices/${details.invoice.id}`)
      .set('Authorization', `Bearer ${another.token}`)
      .expect(404);

    await request(httpServer())
      .get('/api/v1/billing/invoices/' + details.invoice.id + '/status')
      .set('Authorization', 'Bearer ' + another.token)
      .expect(404);
    await postSignedWebhook(webhookBody).expect(200);
    expect(await invoicingRepo.listPaymentsByInvoice(details.invoice.id)).toHaveLength(1);

    const ent = await entitlementService.get(owner.workspace.id);
    expect(ent.planCode).toBe('starter');
    expect(ent.values.seats).toBe(5);

    const usage = await entitlementService.usage(owner.workspace.id);
    const tickets = usage.meters.find((meter) => meter.bucket_key === 'tickets');
    expect(tickets).toMatchObject({
      granted: 500,
      resets_at: ent.currentPeriodEnd?.toISOString(),
    });
    expect(tickets?.buckets).toHaveLength(1);
    const consume = (amount: number) =>
      entitlementService.consume('tickets', amount, {
        workspaceId: owner.workspace.id,
        idempotencyKey: 'upgrade-' + amount,
        refType: 'ticket',
        refId: owner.workspace.id,
      });
    await expect(consume(500)).resolves.toMatchObject({ used: 500, granted: 500 });
    await expect(consume(1)).rejects.toMatchObject({ code: 'quota_exceeded' });
  });

  it('notifies only the paying workspace of a paid invoice and updated entitlements', async () => {
    const owner = await createOwnerWorkspace('pay-live');
    const other = await createOwnerWorkspace('pay-isolated');
    const checkout = await billingService.checkout(
      owner.workspace.id,
      { plan_code: 'starter', interval: 'month' },
      owner.user.id,
    );
    const endpoint = (await app.getUrl()) + '/agent';
    const clients = [owner, other].map(({ token }) =>
      io(endpoint, {
        auth: { token },
        transports: ['websocket'],
        autoConnect: false,
        reconnection: false,
        forceNew: true,
      }),
    );
    const paid = [jest.fn(), jest.fn()];
    const changed = [jest.fn(), jest.fn()];
    try {
      await Promise.all(
        clients.map(
          (socket, index) =>
            new Promise<void>((resolve, reject) => {
              socket.once('connect', () => resolve());
              socket.once('connect_error', reject);
              socket.on('billing.invoice_paid', paid[index]!);
              socket.on('entitlements.updated', changed[index]!);
              socket.connect();
            }),
        ),
      );
      await postSignedWebhook({
        id: 901_801,
        gateway: 'Vietcombank',
        transactionDate: '2026-12-15 10:00:00',
        accountNumber: receivingAccount,
        code: checkout.invoice.payment_code,
        content: checkout.invoice.payment_code,
        transferType: 'in',
        transferAmount: checkout.invoice.total,
      }).expect(200);

      // A marker over each connection establishes that earlier events were delivered.
      const events = app.get(EventEmitter2);
      await Promise.all(
        clients.map(
          (socket, index) =>
            new Promise<void>((resolve, reject) => {
              const workspaceId = [owner, other][index]!.workspace.id;
              const marker = 'marker-' + workspaceId;
              const timeout = setTimeout(() => reject(new Error('Missing billing update')), 5_000);
              socket.on('billing.invoice_paid', (payload: { invoice_id: string }) => {
                if (payload.invoice_id !== marker) return;
                clearTimeout(timeout);
                resolve();
              });
              events.emit(DOMAIN_EVENTS.INVOICE_PAID, { workspaceId, invoiceId: marker });
            }),
        ),
      );
      expect(paid[0]).toHaveBeenCalledWith({
        workspace_id: owner.workspace.id,
        invoice_id: checkout.invoice.id,
      });
      expect(paid[1]!.mock.calls).toEqual([
        [
          {
            workspace_id: other.workspace.id,
            invoice_id: 'marker-' + other.workspace.id,
          },
        ],
      ]);
      expect(changed[0]).toHaveBeenCalledWith({ workspace_id: owner.workspace.id });
      expect(changed[1]).not.toHaveBeenCalled();
    } finally {
      for (const socket of clients) socket.disconnect();
    }
  });

  it('T-PAY-03..07: handles partial + remainder, overpayment -> credit_balance, late expired, wrong account, out & unknown code', async () => {
    const owner = await createOwnerWorkspace('sepay-matching');

    // 1. Checkout Starter (299,000) -> pay 100,000 partial, then 250,000 (overpaid by 51,000!)
    const checkout = await billingService.checkout(
      owner.workspace.id,
      { plan_code: 'starter', interval: 'month' },
      owner.user.id,
    );
    const code = checkout.invoice.payment_code;

    // Partial payment (100,000)
    await postSignedWebhook({
      id: 900_101,
      gateway: 'Vietcombank',
      transactionDate: '2026-12-15 11:00:00',
      accountNumber: receivingAccount,
      code: null,
      content: `chuyen khoan dot 1 ${code.toLowerCase()}`,
      transferType: 'in',
      transferAmount: 100_000,
    }).expect(200);

    const afterPartial = await invoicingRepo.findInvoiceById(checkout.invoice.id);
    expect(afterPartial?.status).toBe('open');
    expect(afterPartial?.amountPaid).toBe(100_000);
    expect(afterPartial?.amountRemaining).toBe(199_000);

    // Remainder + 51,000 overpayment (250,000) -> marks paid + credits 51,000 VND to workspace credit_balance!
    await postSignedWebhook({
      id: 900_102,
      gateway: 'Vietcombank',
      transactionDate: '2026-12-15 11:05:00',
      accountNumber: receivingAccount,
      code,
      content: `dot 2 ${code}`,
      transferType: 'in',
      transferAmount: 250_000,
    }).expect(200);

    const afterFull = await invoicingRepo.findInvoiceById(checkout.invoice.id);
    expect(afterFull?.status).toBe('paid');
    expect(afterFull?.overpaidAmount).toBe(51_000);

    const wsAfterOverpay = await workspaceRepo.findWorkspaceById(owner.workspace.id);
    expect(wsAfterOverpay?.creditBalance).toBe(51_000);

    // 2. Upgrade Starter -> Business auto-applies 51,000 credit_balance + proration!
    const upgradeCheckout = await billingService.checkout(
      owner.workspace.id,
      { plan_code: 'business', interval: 'month' },
      owner.user.id,
    );
    expect(upgradeCheckout.invoice.kind).toBe('upgrade');
    expect(upgradeCheckout.invoice.credit_applied).toBe(51_000);
    expect(upgradeCheckout.invoice.total).toBeLessThan(899_000);

    // 3. Late payment on an expired invoice (<= 30 days old): mark expired then pay -> accepted + is_late_payment!
    await connection
      .db!.collection('invoices')
      .updateOne(
        { _id: new Types.ObjectId(upgradeCheckout.invoice.id) },
        { $set: { status: 'expired', expires_at: new Date(Date.now() - 2 * 24 * 3600 * 1000) } },
      );

    await postSignedWebhook({
      id: 900_103,
      gateway: 'Vietcombank',
      transactionDate: '2026-12-15 11:10:00',
      accountNumber: receivingAccount,
      code: upgradeCheckout.invoice.payment_code,
      content: upgradeCheckout.invoice.payment_code,
      transferType: 'in',
      transferAmount: upgradeCheckout.invoice.total,
    }).expect(200);

    const lateInv = await invoicingRepo.findInvoiceById(upgradeCheckout.invoice.id);
    expect(lateInv?.status).toBe('paid');
    expect(lateInv?.isLatePayment).toBe(true);
    expect((await entitlementService.get(owner.workspace.id)).planCode).toBe('business');

    // 4. Wrong receiving account -> ignored; outbound transfer -> ignored; unknown code -> unmatched
    await postSignedWebhook({
      id: 900_104,
      gateway: 'Vietcombank',
      transactionDate: '2026-12-15 11:15:00',
      accountNumber: '9999999999',
      code: null,
      content: 'wrong account',
      transferType: 'in',
      transferAmount: 50_000,
    }).expect(200);
    await postSignedWebhook({
      id: 900_105,
      gateway: 'Vietcombank',
      transactionDate: '2026-12-15 11:16:00',
      accountNumber: receivingAccount,
      code: null,
      content: 'refund out',
      transferType: 'out',
      transferAmount: 50_000,
    }).expect(200);
    await postSignedWebhook({
      id: 900_106,
      gateway: 'Vietcombank',
      transactionDate: '2026-12-15 11:17:00',
      accountNumber: receivingAccount,
      code: null,
      content: 'chuyen tien khong ma',
      transferType: 'in',
      transferAmount: 123_000,
    }).expect(200);

    const ignored = await invoicingRepo.listTransactions({ status: 'ignored' });
    expect(ignored.some((t) => t.sepayId === 900_104)).toBe(true);
    expect(ignored.some((t) => t.sepayId === 900_105)).toBe(true);

    const unmatched = await invoicingRepo.listTransactions({ status: 'unmatched' });
    expect(unmatched.some((t) => t.sepayId === 900_106)).toBe(true);
    await connection
      .collection('payment_transactions')
      .updateOne({ sepay_id: 900_106 }, { $set: { received_at: new Date(Date.now() - 3700000) } });
    await sepayService.reconcilePendingPaidInvoices();
    expect(app.get(MetricsService).renderPrometheus(true)).toContain(
      'kconnect_billing_events_total{event="stale_unmatched_scan"} 1',
    );
  });

  it('T-PAY-08 & T-PAY-09: reconciles half-applied payments after crash and recovers missed webhooks via SePay poller', async () => {
    const owner = await createOwnerWorkspace('sepay-reconcile');

    // T-PAY-08: Arm crash right between invoice paid and subscription applied
    const addonCheckout = await billingService.checkoutAddOnPack(
      owner.workspace.id,
      { add_on_code: 'addon_tickets_1000', quantity: 1 },
      owner.user.id,
    );
    sepayService.armApplyFailureOnce();

    await postSignedWebhook({
      id: 900_201,
      gateway: 'Vietcombank',
      transactionDate: '2026-12-15 12:00:00',
      accountNumber: receivingAccount,
      code: addonCheckout.invoice.payment_code,
      content: addonCheckout.invoice.payment_code,
      transferType: 'in',
      transferAmount: 199_000,
    }).expect(200);

    const unapplied = await invoicingRepo.findInvoiceById(addonCheckout.invoice.id);
    expect(unapplied?.status).toBe('paid');
    expect(unapplied?.appliedToSubscriptionAt).toBeNull();

    // PaymentReconcileJob heals the half-applied invoice and grants +1,000 tickets bucket!
    const healed = await sepayService.reconcilePendingPaidInvoices();
    expect(healed.recovered).toBeGreaterThanOrEqual(1);

    const afterHeal = await invoicingRepo.findInvoiceById(addonCheckout.invoice.id);
    expect(afterHeal?.appliedToSubscriptionAt).not.toBeNull();
    const buckets = await bucketRepo.listActiveBuckets(owner.workspace.id, new Date(), 'tickets');
    expect(buckets.some((b) => b.source === 'addon' && b.granted === 1000)).toBe(true);

    // T-PAY-09: Missed webhook recovered by SepayPollerJob; duplicate skipped!
    const starterCheckout = await billingService.checkout(
      owner.workspace.id,
      { plan_code: 'starter', interval: 'month' },
      owner.user.id,
    );

    pollerMock.fetchTransactions.mockResolvedValueOnce([
      // Duplicate of already-processed 900_201 -> must be skipped
      {
        id: 900_201,
        gateway: 'Vietcombank',
        transactionDate: '2026-12-15 12:00:00',
        accountNumber: receivingAccount,
        code: addonCheckout.invoice.payment_code,
        content: addonCheckout.invoice.payment_code,
        transferType: 'in',
        transferAmount: 199_000,
      },
      // Missed webhook 900_202 -> must activate Starter!
      {
        id: 900_202,
        gateway: 'Vietcombank',
        transactionDate: '2026-12-15 12:15:00',
        accountNumber: receivingAccount,
        code: starterCheckout.invoice.payment_code,
        content: starterCheckout.invoice.payment_code,
        transferType: 'in',
        transferAmount: 299_000,
      },
    ]);

    const pollRes = await sepayService.pollSepayTransactions(new Date());
    expect(pollRes).toEqual({ fetched: 2, newlyIngested: 1, duplicates: 1 });
    const metrics = app.get(MetricsService).renderPrometheus(true);
    expect(metrics).toContain('kconnect_billing_events_total{event="poll_recovered"} 1');
    expect(metrics).toContain('kconnect_billing_events_total{event="paid_unapplied_scan"} 1');
    expect((await entitlementService.get(owner.workspace.id)).planCode).toBe('starter');

    const usage = await entitlementService.usage(owner.workspace.id);
    const tickets = usage.meters.find((meter) => meter.bucket_key === 'tickets');
    expect(tickets?.granted).toBe(1500);
    expect(tickets?.buckets.map((bucket) => bucket.source)).toEqual(['plan', 'addon']);

    const report = await sepayService.getDailyReconciliationReport(
      new Date('2026-12-15T00:00:00Z'),
    );
    expect(report.bank_inflow_count).toBeGreaterThan(0);
    expect(report.matched_invoice_count).toBeGreaterThan(0);
  });

  it('accounts for concurrent partial transfers, duplicate credits and the Vietnam midnight boundary', async () => {
    const owner = await createOwnerWorkspace('sepay-daily');
    const { invoice } = await billingService.checkout(
      owner.workspace.id,
      { plan_code: 'starter', interval: 'month' },
      owner.user.id,
    );
    const send = (id: number, transferAmount: number, transactionDate: string) =>
      postSignedWebhook({
        id,
        gateway: 'Vietcombank',
        transactionDate,
        accountNumber: receivingAccount,
        code: invoice.payment_code,
        content: invoice.payment_code,
        transferType: 'in',
        transferAmount,
      }).expect(200);

    const day = new Date('2026-10-17T17:00:00Z');
    await send(910_001, 50_000, '2026-10-17 23:59:59');
    await Promise.all([
      send(910_002, 150_000, '2026-10-18 00:00:00'),
      send(910_003, 150_000, '2026-10-18 00:00:00'),
    ]);
    await send(910_004, 12_000, '2026-10-18 00:01:00');
    const workspace = await workspaceRepo.findWorkspaceById(owner.workspace.id);
    expect(workspace?.creditBalance).toBe(63_000);
    expect(await invoicingRepo.listPaymentsByInvoice(invoice.id)).toHaveLength(3);
    expect(
      await sepayService.getDailyReconciliationReport(new Date(day.getTime() - 1)),
    ).toMatchObject({
      matched_invoice_total: 50_000,
      discrepancy_vnd: 0,
    });
    expect(await sepayService.getDailyReconciliationReport(day)).toMatchObject({
      date: '2026-10-18',
      bank_inflow_total: 312_000,
      matched_invoice_total: 249_000,
      overpaid_credited_total: 63_000,
      discrepancy_vnd: 0,
    });
  });

  it('persists one report per bank day and alerts on an unaccounted transfer', async () => {
    const now = new Date('2026-10-20T17:30:00Z');
    const date = '2026-10-20';
    const statements = connection.collection('sepay_daily_reports');
    const tx = await sepayService.processTransaction(
      {
        id: 910_006,
        gateway: 'Vietcombank',
        accountNumber: receivingAccount,
        transactionDate: date + ' 12:00:00',
        content: 'UNKNOWN',
        transferType: 'in',
        transferAmount: 40_000,
      },
      'webhook',
      true,
    );
    await sepayService.runDailyReport(now);
    expect(await statements.findOne({ date })).toMatchObject({
      unmatched_tx_total: 40_000,
      discrepancy_vnd: 0,
    });
    // Simulate a legacy inconsistency with no matching payment row.
    await invoicingRepo.updateTransactionStatus(tx.transaction_id, { status: 'matched' });
    const alert = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    try {
      await sepayService.runDailyReport(now);
      await sepayService.runDailyReport(now);
      expect(await statements.countDocuments({ date })).toBe(1);
      expect(app.get(MetricsService).renderPrometheus(true)).toContain(
        'kconnect_billing_events_total{event="daily_mismatch"} 1',
      );
      expect(await statements.findOne({ date })).toMatchObject({ discrepancy_vnd: 40_000 });
      expect(
        alert.mock.calls.filter(([, message]) => message === 'SePay bank reconciliation mismatch'),
      ).toHaveLength(1);
    } finally {
      alert.mockRestore();
    }
  });

  it('rolls back a failed payment write and safely retries the stored transaction', async () => {
    const owner = await createOwnerWorkspace('sepay-retry');
    const { invoice } = await billingService.checkout(
      owner.workspace.id,
      { plan_code: 'starter', interval: 'month' },
      owner.user.id,
    );
    const payment = {
      id: 910_005,
      gateway: 'Vietcombank',
      transactionDate: '2026-10-19 10:00:00',
      accountNumber: receivingAccount,
      code: invoice.payment_code,
      content: invoice.payment_code,
      transferType: 'in' as const,
      transferAmount: 299_000,
    };
    const insert = jest.spyOn(invoicingRepo, 'createPayment');
    insert.mockRejectedValueOnce(new Error('payment insert failed'));
    try {
      await expect(sepayService.processTransaction(payment, 'webhook', true)).rejects.toThrow(
        'payment insert failed',
      );
      expect(await invoicingRepo.findInvoiceById(invoice.id)).toMatchObject({
        amountPaid: 0,
        status: 'open',
      });
      await sepayService.processTransaction(payment, 'poller', true);
      expect(await invoicingRepo.listPaymentsByInvoice(invoice.id)).toHaveLength(1);
      expect((await entitlementService.get(owner.workspace.id)).planCode).toBe('starter');
    } finally {
      insert.mockRestore();
    }
  });

  it('retries a failed SePay window from the last successful cursor', async () => {
    const start = new Date('2027-01-15T03:00:00.000Z');
    const tenMinutes = 10 * 60_000;
    pollerMock.fetchTransactions.mockResolvedValueOnce([]);
    await sepayService.pollSepayTransactions(start);
    const saved = await connection
      .collection('platform_settings')
      .findOne({ key: 'sepay_poll_cursor' });
    expect(saved?.value).toEqual(start);
    pollerMock.fetchTransactions.mockRejectedValueOnce(new Error('SePay unavailable'));
    await expect(
      sepayService.pollSepayTransactions(new Date(start.getTime() + tenMinutes)),
    ).rejects.toThrow('SePay unavailable');
    expect(app.get(MetricsService).renderPrometheus(true)).toContain(
      'kconnect_billing_events_total{event="poll_failure"} 1',
    );
    pollerMock.fetchTransactions.mockResolvedValueOnce([]);
    await sepayService.pollSepayTransactions(new Date(start.getTime() + 2 * tenMinutes));
    expect(pollerMock.fetchTransactions.mock.calls.at(-1)?.[0].sinceDate).toEqual(
      new Date('2027-01-15T02:00:00.000Z'),
    );
  });

  it('S6.7 lifecycle: downgrade blockers, renewal/dunning/past_due -> auto-downgrade-to-Free lock-not-delete & auto-restore on upgrade', async () => {
    const owner = await createOwnerWorkspace('lifecycle-ws');
    const t0 = new Date('2026-12-01T00:00:00Z');
    billingService.setClock(() => t0);
    entitlementService.setClock(() => t0);

    // Activate Starter plan directly via paid checkout
    const checkout = await billingService.checkout(
      owner.workspace.id,
      { plan_code: 'starter', interval: 'month' },
      owner.user.id,
    );
    await postSignedWebhook({
      id: 900_301,
      gateway: 'Vietcombank',
      transactionDate: '2026-12-01 00:05:00',
      accountNumber: receivingAccount,
      code: checkout.invoice.payment_code,
      content: checkout.invoice.payment_code,
      transferType: 'in',
      transferAmount: 299_000,
    }).expect(200);

    // Add 3 extra active members (total = 4 active seats > Free limit of 2)
    for (let i = 1; i <= 3; i += 1) {
      const u = await userRepo.create({
        email: `extra-${i}-${randomBytes(3).toString('hex')}@acme.test`,
        fullName: `Agent ${i}`,
        role: 'agent',
        status: 'active',
        passwordHash: '$argon2id$v=19$m=65536,t=3,p=1$fakehash$fakehash',
        locale: 'en',
        timeZone: 'UTC',
        emailVerifiedAt: new Date(),
      });
      await connection.db!.collection('workspace_members').insertOne({
        workspace_id: new Types.ObjectId(owner.workspace.id),
        user_id: new Types.ObjectId(u.id),
        role: 'agent',
        status: 'active',
        availability: 'offline',
        max_concurrent_tickets: 10,
        open_ticket_count: 0,
        skills: [],
        languages: ['en'],
        created_at: new Date(t0.getTime() + i * 1000),
        updated_at: new Date(t0.getTime() + i * 1000),
        version: 1,
      });
    }

    // T6.7.4: Scheduled downgrade to Free blocked when 4 active seats > 2 Free limit!
    const downgradeBlocked = await request(httpServer())
      .post('/api/v1/billing/downgrade')
      .set('Authorization', `Bearer ${owner.token}`)
      .send({ plan_code: 'free', interval: 'month' })
      .expect(422);
    const blockers = (downgradeBlocked.body as ApiFailure).error.details?.blockers as Array<{
      feature: string;
      current: number;
      target_limit: number;
    }>;
    expect(
      blockers.some((b) => b.feature === 'seats' && b.current === 4 && b.target_limit === 2),
    ).toBe(true);

    // T6.7.5: Advance clock to D-5 (inside 7-day renewal lead window) -> creates renewal invoice + dunning!
    const dMinus5 = new Date('2026-12-27T00:00:00Z');
    billingService.setClock(() => dMinus5);
    const tickLead = await billingService.runBillingLifecycleTick(dMinus5);
    expect(tickLead.renewalInvoicesCreated).toBeGreaterThanOrEqual(1);
    expect(tickLead.dunningNotified).toBeGreaterThanOrEqual(1);

    // Advance clock to D+2 (past period end, inside 7-day grace) -> moves to past_due!
    const dPlus2 = new Date('2027-01-03T00:00:00Z');
    billingService.setClock(() => dPlus2);
    const tickPastDue = await billingService.runBillingLifecycleTick(dPlus2);
    expect(tickPastDue.movedToPastDue).toBeGreaterThanOrEqual(1);
    const subPastDue = await catalogRepo.findSubscriptionByWorkspaceId(owner.workspace.id);
    expect(subPastDue?.status).toBe('past_due');

    // T6.7.6: Advance clock past grace_ends_at (D+9) -> auto-downgrade to Free, LOCK (not delete) excess seats!
    const dPlus9 = new Date('2027-01-10T00:00:00Z');
    billingService.setClock(() => dPlus9);
    entitlementService.setClock(() => dPlus9);
    const tickGraceEnd = await billingService.runBillingLifecycleTick(dPlus9);
    expect(tickGraceEnd.autoDowngradedToFree).toBeGreaterThanOrEqual(1);

    const entFree = await entitlementService.get(owner.workspace.id);
    expect(entFree.planCode).toBe('free');

    const membersAfterLock = await workspaceRepo.listMembersByWorkspace(owner.workspace.id);
    expect(membersAfterLock).toHaveLength(4); // ZERO deleted!
    expect(membersAfterLock.filter((m) => m.status === 'active')).toHaveLength(2); // owner + 1 oldest
    expect(membersAfterLock.filter((m) => m.status === 'disabled_by_plan')).toHaveLength(2);

    // Re-upgrading to Starter automatically restores all disabled_by_plan members!
    const reUpgrade = await billingService.checkout(
      owner.workspace.id,
      { plan_code: 'starter', interval: 'month' },
      owner.user.id,
    );
    await postSignedWebhook({
      id: 900_302,
      gateway: 'Vietcombank',
      transactionDate: '2027-01-10 01:00:00',
      accountNumber: receivingAccount,
      code: reUpgrade.invoice.payment_code,
      content: reUpgrade.invoice.payment_code,
      transferType: 'in',
      transferAmount: 299_000,
    }).expect(200);

    const membersAfterRestore = await workspaceRepo.listMembersByWorkspace(owner.workspace.id);
    expect(membersAfterRestore.filter((m) => m.status === 'active')).toHaveLength(4);
    expect(membersAfterRestore.filter((m) => m.status === 'disabled_by_plan')).toHaveLength(0);

    // T6.7.7: Cancel at period end + resubscribe
    await request(httpServer())
      .post('/api/v1/billing/cancel')
      .set('Authorization', `Bearer ${owner.token}`)
      .expect(200);
    expect(
      (await catalogRepo.findSubscriptionByWorkspaceId(owner.workspace.id))?.cancelAtPeriodEnd,
    ).toBe(true);

    await request(httpServer())
      .post('/api/v1/billing/resubscribe')
      .set('Authorization', `Bearer ${owner.token}`)
      .expect(200);
    expect(
      (await catalogRepo.findSubscriptionByWorkspaceId(owner.workspace.id))?.cancelAtPeriodEnd,
    ).toBe(false);

    billingService.resetClock();
    entitlementService.resetClock();
  });
});
