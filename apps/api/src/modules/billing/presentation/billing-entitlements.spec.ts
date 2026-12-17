import { randomBytes } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { getConnectionToken } from '@nestjs/mongoose';
import { Test } from '@nestjs/testing';
import { Types, type Connection } from 'mongoose';
import request from 'supertest';
import { up as runBillingCatalogSeedMigration } from '../../../../migrations/202612150016-billing-catalog-seed.migration';
import {
  startTestMongoReplSet,
  type TestMongoContext,
} from '../../../../test/helpers/mongo-replset.util';
import { AppModule } from '../../../app.module';
import { configureApplication } from '../../../bootstrap.util';
import { AppError } from '../../../common/errors/app-error.util';
import type { ConsumeQuotaResult } from '../../../common/billing/entitlement.port';
import {
  DOMAIN_EVENTS,
  type EntitlementsChangedEvent,
} from '../../../common/events/domain-events.constants';
import { MetricsService } from '../../../common/observability/metrics.service';
import { MAIL_PORT } from '../../../common/mail/mail.port';
import { AuthService } from '../../auth';
import { USER_REPOSITORY, type UserRepository } from '../../users';
import { WorkspacesService } from '../../workspaces';
import { BillingCatalogService } from '../application/billing-catalog.service';
import { EntitlementService } from '../application/entitlement.service';
import { PeriodRolloverJob } from '../application/period-rollover.job';
import { QuotaNotificationListener } from '../application/quota-notification.listener';
import {
  BILLING_CATALOG_REPOSITORY,
  USAGE_BUCKET_REPOSITORY,
  type BillingCatalogRepository,
  type UsageBucketRepository,
} from '../domain/billing.repository';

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

describe('S6.5 & S6.6 Billing plans, entitlements, atomic quotas & 402 enforcement', () => {
  jest.setTimeout(30_000);
  let mongoCtx: TestMongoContext;
  let app: INestApplication;
  let connection: Connection;
  let catalogService: BillingCatalogService;
  let entitlementService: EntitlementService;
  let catalogRepo: BillingCatalogRepository;
  let bucketRepo: UsageBucketRepository;
  let rolloverJob: PeriodRolloverJob;
  let quotaListener: QuotaNotificationListener;
  let workspacesService: WorkspacesService;
  let userRepo: UserRepository;
  let authService: AuthService;
  let events: EventEmitter2;

  beforeAll(async () => {
    mongoCtx = await startTestMongoReplSet();
    process.env.MONGODB_URI = mongoCtx.uri;
    process.env.MONGODB_DB_NAME = mongoCtx.dbName;
    process.env.JWT_ACCESS_SECRET = randomBytes(32).toString('hex');
    process.env.APP_ENCRYPTION_KEY = randomBytes(32).toString('base64');
    process.env.FEATURE_MULTI_TENANT = 'true';
    process.env.FEATURE_EMAIL_CHANNEL = 'true';
    process.env.ENABLE_SCHEDULED_JOBS = 'false';
    process.env.NODE_ENV = 'test';

    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(MAIL_PORT)
      .useValue({ send: jest.fn().mockResolvedValue({ messageId: 'mock-id' }) })
      .compile();

    app = moduleRef.createNestApplication();
    configureApplication(app);
    await app.init();

    connection = app.get<Connection>(getConnectionToken());
    await connection.asPromise();
    catalogService = app.get(BillingCatalogService);
    entitlementService = app.get(EntitlementService);
    catalogRepo = app.get(BILLING_CATALOG_REPOSITORY);
    bucketRepo = app.get(USAGE_BUCKET_REPOSITORY);
    rolloverJob = app.get(PeriodRolloverJob);
    quotaListener = app.get(QuotaNotificationListener);
    workspacesService = app.get(WorkspacesService);
    userRepo = app.get(USER_REPOSITORY);
    authService = app.get(AuthService);
    events = app.get(EventEmitter2);

    await runBillingCatalogSeedMigration(
      connection.db as unknown as Parameters<typeof runBillingCatalogSeedMigration>[0],
    );
  });

  afterAll(async () => {
    entitlementService?.resetClock();
    delete process.env.FEATURE_MULTI_TENANT;
    await app?.close();
    await mongoCtx?.cleanup();
  });

  async function createOwnerWorkspaceSession(slug: string, planCode?: string) {
    const email = `${slug}-${randomBytes(3).toString('hex')}@acme.test`;
    const user = await userRepo.create({
      email,
      fullName: `Owner ${slug}`,
      role: 'admin',
      status: 'active',
      passwordHash: '$argon2id$v=19$m=65536,t=3,p=1$fakehash$fakehash',
      locale: 'en',
      timeZone: 'UTC',
      emailVerifiedAt: new Date(),
    });

    const { workspace } = await workspacesService.createWorkspaceWithOwner({
      name: `Workspace ${slug}`,
      slug,
      ownerUserId: user.id,
      locale: 'en',
      timeZone: 'UTC',
    });

    await entitlementService.ensureFreeSubscriptionForWorkspace(workspace.id);

    if (planCode && planCode !== 'free') {
      const targetPlan = await catalogRepo.findPlanByCode(planCode);
      const sub = await catalogRepo.findSubscriptionByWorkspaceId(workspace.id);
      if (targetPlan && sub) {
        await catalogRepo.updateSubscription(sub.id, {
          planId: targetPlan.id,
          planVersion: targetPlan.planVersion,
        });
        entitlementService.invalidateCache(workspace.id);
      }
    }

    const issued = await authService.issueSessionForUser(user, {}, workspace.id);
    return { user, workspace, accessToken: issued.accessToken };
  }

  const httpServer = () => app.getHttpServer() as Parameters<typeof request>[0];

  it('serves seeded public plans/prices/add-ons, preserves price history & grandfathers plan versions', async () => {
    const res = await request(httpServer()).get('/api/v1/plans/public').expect(200);
    const body = res.body as ApiSuccess<{
      plans: Array<{ code: string; prices?: Array<{ interval: string; amount: number }> }>;
      features: Array<{ key: string }>;
      add_on_packs: Array<{ code: string; price_amount: number }>;
    }>;

    const codes = body.data.plans.map((p) => p.code);
    expect(codes).toEqual(['free', 'starter', 'business']);
    expect(codes).not.toContain('enterprise');
    expect(codes).not.toContain('restricted');
    expect(body.data.features.length).toBeGreaterThanOrEqual(20);
    expect(body.data.add_on_packs.length).toBeGreaterThanOrEqual(3);

    const starter = await catalogRepo.findPlanByCode('starter');
    expect(starter).not.toBeNull();

    // Price updates deactivate old row instead of mutating it (T6.5.3)
    const oldPrices = await catalogRepo.listPlanPrices(starter!.id, true);
    const oldMonthly = oldPrices.find((p) => p.interval === 'month')!;
    const newMonthly = await catalogService.createPlanPrice(starter!.id, 'month', 349_000);
    expect(newMonthly.amount).toBe(349_000);
    expect(newMonthly.isActive).toBe(true);
    const refreshedOld = await catalogRepo.findPlanPriceById(oldMonthly.id);
    expect(refreshedOld?.isActive).toBe(false);
    expect(refreshedOld?.amount).toBe(299_000);

    // Grandfathering: active plan edit bumps planVersion; existing subscriber keeps v1 until migrated (T6.5.2)
    const session = await createOwnerWorkspaceSession('grandfathered-ws', 'starter');
    const before = await entitlementService.get(session.workspace.id);
    expect(before.values.seats).toBe(5);
    expect(before.planVersion).toBe(1);

    await catalogService.updatePlan(starter!.id, {
      entitlements: { ...starter!.entitlements, seats: 8 },
    });
    entitlementService.invalidateCache(session.workspace.id);

    const stillGrandfathered = await entitlementService.get(session.workspace.id);
    expect(stillGrandfathered.planVersion).toBe(1);
    expect(stillGrandfathered.values.seats).toBe(5);

    const dryRun = await catalogService.migrateSubscribers(starter!.id, { dryRun: true });
    expect(dryRun.affected_count).toBeGreaterThanOrEqual(1);
    expect(dryRun.migrated_count).toBe(0);

    const applied = await catalogService.migrateSubscribers(starter!.id, {
      dryRun: false,
      reason: 'Upgrade all Starter workspaces to 8 seats',
    });
    expect(applied.migrated_count).toBeGreaterThanOrEqual(1);
    const afterMigrate = await entitlementService.get(session.workspace.id);
    expect(afterMigrate.planVersion).toBe(2);
    expect(afterMigrate.values.seats).toBe(8);
  });

  it('resolves overrides -> plan -> defaults, handles suspended restricted plan & invalidates cache on event', async () => {
    const session = await createOwnerWorkspaceSession('resolution-ws', 'free');
    const sub = (await catalogRepo.findSubscriptionByWorkspaceId(session.workspace.id))!;

    const base = await entitlementService.get(session.workspace.id);
    expect(base.values.api_access).toBe(false);
    expect(base.values.seats).toBe(2);

    // Admin override takes precedence over plan
    await catalogRepo.updateSubscription(sub.id, {
      entitlementOverrides: { api_access: true, seats: 9 },
      overrideExpiresAt: new Date(Date.now() + 3600_000),
    });

    // Cached until entitlements.changed event fires
    expect((await entitlementService.get(session.workspace.id)).values.seats).toBe(2);

    events.emit(DOMAIN_EVENTS.ENTITLEMENTS_CHANGED, {
      workspaceId: session.workspace.id,
      reason: 'override_set',
    } satisfies EntitlementsChangedEvent);

    const overridden = await entitlementService.get(session.workspace.id);
    expect(overridden.values.api_access).toBe(true);
    expect(overridden.values.seats).toBe(9);

    // Suspended subscription resolves to restricted pseudo-plan (all flags false, limits 0)
    await catalogRepo.updateSubscription(sub.id, { status: 'suspended' });
    events.emit(DOMAIN_EVENTS.ENTITLEMENTS_CHANGED, {
      workspaceId: session.workspace.id,
      reason: 'suspended',
    } satisfies EntitlementsChangedEvent);

    const restricted = await entitlementService.get(session.workspace.id);
    expect(restricted.isRestricted).toBe(true);
    expect(restricted.values.api_access).toBe(false);
    expect(restricted.values.seats).toBe(0);
    expect(restricted.values.tickets_per_month).toBe(0);
  });

  it('T-BIL-01 & T-BIL-02: handles 50 parallel consumes against granted=10, split buckets, idempotency & refund', async () => {
    const session = await createOwnerWorkspaceSession('concurrency-ws', 'free');
    const sub = (await catalogRepo.findSubscriptionByWorkspaceId(session.workspace.id))!;
    const now = new Date('2026-12-15T10:00:00Z');
    entitlementService.setClock(() => now);

    // Override tickets_per_month to 10 and replace plan bucket with granted=10
    await catalogRepo.updateSubscription(sub.id, {
      entitlementOverrides: { tickets_per_month: 10 },
    });
    entitlementService.invalidateCache(session.workspace.id);

    await connection.db!.collection('usage_buckets').deleteMany({
      workspace_id: new Types.ObjectId(session.workspace.id),
    });
    await bucketRepo.ensurePlanBucket({
      workspaceId: session.workspace.id,
      bucketKey: 'tickets',
      granted: 10,
      periodStart: new Date('2026-12-01T00:00:00Z'),
      periodEnd: new Date('2027-01-01T00:00:00Z'),
    });

    quotaListener.clearDeliveredAlerts();

    // T-BIL-01: 50 parallel consumes against 10 units -> EXACTLY 10 succeed
    const attempts = await Promise.allSettled(
      Array.from({ length: 50 }, (_, idx) =>
        entitlementService
          .consume('tickets', 1, {
            workspaceId: session.workspace.id,
            idempotencyKey: `parallel-ticket-${idx}`,
            refType: 'ticket',
            refId: `t-${idx}`,
          })
          .then((res) => ({ key: `parallel-ticket-${idx}`, res })),
      ),
    );

    const succeeded = attempts.filter(
      (r): r is PromiseFulfilledResult<{ key: string; res: ConsumeQuotaResult }> =>
        r.status === 'fulfilled',
    );
    const failed = attempts.filter((r) => r.status === 'rejected');
    expect(succeeded).toHaveLength(10);
    expect(failed).toHaveLength(40);
    for (const rej of failed) {
      if (rej.status === 'rejected') {
        expect(rej.reason).toBeInstanceOf(AppError);
        expect((rej.reason as AppError).code).toBe('quota_exceeded');
        expect((rej.reason as AppError).statusCode).toBe(402);
      }
    }

    // Warnings deduped: at most 1 warning_80 and 1 exhausted_100 per period (T6.6.4)
    await new Promise((resolve) => setTimeout(resolve, 25));
    const alerts = quotaListener
      .getDeliveredAlerts()
      .filter((a) => a.workspaceId === session.workspace.id);
    expect(alerts.filter((a) => a.level === 'warning_80').length).toBeLessThanOrEqual(1);
    expect(alerts.filter((a) => a.level === 'exhausted_100')).toHaveLength(1);

    const winningKey = succeeded[0]!.value.key;

    // T-BIL-02: idempotent retry on an already-consumed key succeeds without double-consuming
    const retry = await entitlementService.consume('tickets', 1, {
      workspaceId: session.workspace.id,
      idempotencyKey: winningKey,
      refType: 'ticket',
      refId: 't-winner',
    });
    expect(retry.alreadyConsumed).toBe(true);

    // Refund restores 1 unit cleanly (and double refund is a no-op)
    await entitlementService.refund('tickets', 1, {
      workspaceId: session.workspace.id,
      idempotencyKey: winningKey,
    });
    await entitlementService.refund('tickets', 1, {
      workspaceId: session.workspace.id,
      idempotencyKey: winningKey,
    });

    // Add two top-up buckets with different expiries: earlier expiry MUST drain before later expiry
    const earlyTopUp = await bucketRepo.createGrantBucket({
      workspaceId: session.workspace.id,
      bucketKey: 'tickets',
      source: 'addon',
      granted: 2,
      expiresAt: new Date('2026-12-20T00:00:00Z'),
    });
    const laterTopUp = await bucketRepo.createGrantBucket({
      workspaceId: session.workspace.id,
      bucketKey: 'tickets',
      source: 'grant',
      granted: 5,
      expiresAt: new Date('2027-02-01T00:00:00Z'),
    });

    // Consume 4 units across plan (1 remaining) + earlyTopUp (2) + laterTopUp (1)
    const split = await entitlementService.consume('tickets', 4, {
      workspaceId: session.workspace.id,
      idempotencyKey: 'split-consume-4',
      refType: 'ticket_batch',
      refId: 'batch-1',
    });
    expect(split.consumed).toBe(true);
    expect(split.eventIds).toHaveLength(3);

    const activeAfterSplit = await bucketRepo.listActiveBuckets(
      session.workspace.id,
      now,
      'tickets',
    );
    const earlyState = activeAfterSplit.find((b) => b.id === earlyTopUp.id)!;
    const laterState = activeAfterSplit.find((b) => b.id === laterTopUp.id)!;
    expect(earlyState.used).toBe(2);
    expect(laterState.used).toBe(1);

    // PeriodRolloverJob: advancing into January creates fresh Jan plan bucket (no rollover of Dec plan),
    // expires earlyTopUp (Dec 20), keeps laterTopUp (Feb 1), and reconciler confirms zero drift (T6.6.3)
    const janDate = new Date('2027-01-02T00:00:00Z');
    entitlementService.setClock(() => janDate);
    const rollover = await rolloverJob.runPeriodRollover(janDate);
    expect(rollover.bucketsEnsured).toBeGreaterThan(0);
    expect(app.get(MetricsService).renderPrometheus(true)).toMatch(
      /kconnect_quota_rollover_last_success_timestamp_seconds [1-9]\d+/,
    );

    const janBuckets = await bucketRepo.listActiveBuckets(session.workspace.id, janDate, 'tickets');
    expect(janBuckets.some((b) => b.id === earlyTopUp.id)).toBe(false);
    expect(janBuckets.some((b) => b.id === laterTopUp.id)).toBe(true);
    expect(
      janBuckets.some(
        (b) => b.source === 'plan' && b.periodStart?.toISOString() === '2027-01-01T00:00:00.000Z',
      ),
    ).toBe(true);

    const drifts = await rolloverJob.runUsageReconciliation(janDate);
    expect(drifts.filter((d) => d.workspaceId === session.workspace.id)).toEqual([]);
    entitlementService.resetClock();
  });

  it('enforces @RequiresFeature (402 feature_not_in_plan), @EnforceLimit (402 limit_reached) & serves GET /billing/usage', async () => {
    const freeSession = await createOwnerWorkspaceSession('matrix-free-ws', 'free');
    const bizSession = await createOwnerWorkspaceSession('matrix-biz-ws', 'business');

    // @RequiresFeature('api_access') -> 402 on Free, 200 on Business
    const freeApiTokens = await request(httpServer())
      .get('/api/v1/integrations/api-tokens')
      .set('Authorization', `Bearer ${freeSession.accessToken}`)
      .expect(402);
    expect((freeApiTokens.body as ApiFailure).error.code).toBe('feature_not_in_plan');
    expect((freeApiTokens.body as ApiFailure).error.details?.feature).toBe('api_access');
    expect((freeApiTokens.body as ApiFailure).error.details?.required_plan_hint).toBe('business');

    await request(httpServer())
      .get('/api/v1/integrations/api-tokens')
      .set('Authorization', `Bearer ${bizSession.accessToken}`)
      .expect(200);

    // @RequiresFeature('knowledge_base') -> 402 on Free
    const freeKb = await request(httpServer())
      .post('/api/v1/kb/categories')
      .set('Authorization', `Bearer ${freeSession.accessToken}`)
      .send({ name: 'Getting Started', slug: 'getting-started' })
      .expect(402);
    expect((freeKb.body as ApiFailure).error.code).toBe('feature_not_in_plan');

    // @EnforceLimit('routing_rules') -> Free has limit 0 -> 402 limit_reached
    const freeRouting = await request(httpServer())
      .post('/api/v1/routing-rules')
      .set('Authorization', `Bearer ${freeSession.accessToken}`)
      .send({
        name: 'VIP Rule',
        priority_order: 1,
        conditions: { match: 'all', rules: [] },
        actions: { set_priority: 'high' },
      })
      .expect(402);
    expect((freeRouting.body as ApiFailure).error.code).toBe('limit_reached');
    expect((freeRouting.body as ApiFailure).error.details?.feature).toBe('routing_rules');
    expect((freeRouting.body as ApiFailure).error.details?.limit).toBe(0);

    // Seat gauge enforcement: Free has seats=2, owner=1 -> adding 1 active member succeeds, 3rd blocked with 402!
    const member2 = await userRepo.create({
      email: `agent2-${randomBytes(3).toString('hex')}@acme.test`,
      fullName: 'Agent Two',
      role: 'agent',
      status: 'active',
      passwordHash: '$argon2id$v=19$m=65536,t=3,p=1$fakehash$fakehash',
      locale: 'en',
      timeZone: 'UTC',
      emailVerifiedAt: new Date(),
    });
    await connection.db!.collection('workspace_members').insertOne({
      workspace_id: new Types.ObjectId(freeSession.workspace.id),
      user_id: new Types.ObjectId(member2.id),
      role: 'agent',
      status: 'active',
      availability: 'offline',
      max_concurrent_tickets: 10,
      open_ticket_count: 0,
      skills: [],
      languages: ['en'],
      created_at: new Date(),
      updated_at: new Date(),
      version: 1,
    });

    const inviteOverSeatLimit = await request(httpServer())
      .post('/api/v1/workspaces/current/invitations')
      .set('Authorization', `Bearer ${freeSession.accessToken}`)
      .send({ email: 'agent3@acme.test', role: 'agent' })
      .expect(402);
    expect((inviteOverSeatLimit.body as ApiFailure).error.code).toBe('limit_reached');
    expect((inviteOverSeatLimit.body as ApiFailure).error.details?.feature).toBe('seats');
    expect((inviteOverSeatLimit.body as ApiFailure).error.details?.current).toBe(2);
    expect((inviteOverSeatLimit.body as ApiFailure).error.details?.limit).toBe(2);

    // GET /api/v1/billing/usage returns live gauges + meters + plan summary
    const usageRes = await request(httpServer())
      .get('/api/v1/billing/usage')
      .set('Authorization', `Bearer ${freeSession.accessToken}`)
      .expect(200);
    const usage = (
      usageRes.body as ApiSuccess<{
        plan_code: string;
        gauges: Array<{ feature: string; current: number; limit: number }>;
        meters: Array<{ feature: string; bucket_key: string; granted: number }>;
      }>
    ).data;
    expect(usage.plan_code).toBe('free');
    const seatsGauge = usage.gauges.find((g) => g.feature === 'seats');
    expect(seatsGauge?.current).toBe(2);
    expect(seatsGauge?.limit).toBe(2);
    const ticketsMeter = usage.meters.find((m) => m.bucket_key === 'tickets');
    expect(ticketsMeter?.granted).toBe(100);
  });
});
