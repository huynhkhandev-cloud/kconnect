import { randomBytes } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { getConnectionToken } from '@nestjs/mongoose';
import { Test } from '@nestjs/testing';
import type { Connection } from 'mongoose';
import request from 'supertest';
import type { App } from 'supertest/types';
import { up as runBillingCatalogSeedMigration } from '../../../../migrations/202612150016-billing-catalog-seed.migration';
import {
  startTestMongoReplSet,
  type TestMongoContext,
} from '../../../../test/helpers/mongo-replset.util';
import { AppModule } from '../../../app.module';
import { configureApplication } from '../../../bootstrap.util';
import { PasswordHasherService } from '../../auth';
import {
  BILLING_CATALOG_REPOSITORY,
  EntitlementService,
  type BillingCatalogRepository,
} from '../../billing';
import { USER_REPOSITORY, type UserRepository } from '../../users';
import { WorkspacesService } from '../../workspaces';

interface ApiSuccess<T> {
  success: true;
  data: T;
}

describe('EPIC-9 CDP Dynamic Schema, Medallion Pipeline, AI Repair, Merge/Unmerge & Segments (integration)', () => {
  jest.setTimeout(60_000);

  let mongoCtx: TestMongoContext;
  let app: INestApplication;
  let adminToken: string;
  let workspaceId: string;

  const server = (): App => app.getHttpServer() as App;

  beforeAll(async () => {
    mongoCtx = await startTestMongoReplSet();

    process.env.NODE_ENV = 'test';
    process.env.MONGODB_URI = mongoCtx.uri;
    process.env.MONGODB_DB_NAME = mongoCtx.dbName;
    process.env.JWT_ACCESS_SECRET = randomBytes(32).toString('hex');
    process.env.APP_ENCRYPTION_KEY = Buffer.alloc(32, 0x7b).toString('base64');
    process.env.DASHBOARD_URL = 'https://app.kconnect.test';
    process.env.FEATURE_MULTI_TENANT = 'true';
    process.env.ENABLE_SCHEDULED_JOBS = 'false';
    process.env.LOG_LEVEL = 'silent';

    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleRef.createNestApplication();
    configureApplication(app);
    await app.init();

    const connection = app.get<Connection>(getConnectionToken());
    await connection.asPromise();
    await runBillingCatalogSeedMigration(
      connection.db as unknown as Parameters<typeof runBillingCatalogSeedMigration>[0],
    );

    const userRepo = app.get<UserRepository>(USER_REPOSITORY);
    const hasher = app.get(PasswordHasherService);
    const workspacesService = app.get(WorkspacesService);
    const entitlementService = app.get(EntitlementService);
    const passwordHash = await hasher.hash('StrongPass123!');

    const admin = await userRepo.create({
      email: 'cdp-admin@kconnect.test',
      passwordHash,
      fullName: 'CDP Admin',
      role: 'admin',
      status: 'active',
      emailVerifiedAt: new Date(),
    });

    const { workspace } = await workspacesService.createWorkspaceWithOwner({
      name: 'CDP Test Workspace',
      slug: 'cdp-test-ws',
      ownerUserId: admin.id,
      locale: 'vi',
      timeZone: 'Asia/Ho_Chi_Minh',
    });
    workspaceId = workspace.id;
    await entitlementService.ensureFreeSubscriptionForWorkspace(workspace.id);

    const login = await request(server())
      .post('/api/v1/auth/login')
      .send({ email: 'cdp-admin@kconnect.test', password: 'StrongPass123!' })
      .expect(200);
    adminToken = (login.body as ApiSuccess<{ access_token: string }>).data.access_token;
  });

  afterAll(async () => {
    delete process.env.FEATURE_MULTI_TENANT;
    if (app) await app.close();
    if (mongoCtx) await mongoCtx.cleanup();
  });

  it('S9.8 enforces 402 plan gating on Free plan, then unlocks CDP on Enterprise plan', async () => {
    const blocked = await request(server())
      .get('/api/v1/cdp/fields')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(402);
    expect((blocked.body as { error: { code: string } }).error.code).toBe('feature_not_in_plan');

    // Upgrade to Enterprise plan (includes cdp, cdp_ai_cleaning, unlimited records/fields)
    const catalogRepo = app.get<BillingCatalogRepository>(BILLING_CATALOG_REPOSITORY);
    const entitlementService = app.get(EntitlementService);
    const enterprisePlan = await catalogRepo.findPlanByCode('enterprise');
    const sub = await catalogRepo.findSubscriptionByWorkspaceId(workspaceId);
    await catalogRepo.updateSubscription(sub!.id, {
      planId: enterprisePlan!.id,
      planVersion: enterprisePlan!.planVersion,
    });
    entitlementService.invalidateCache(workspaceId);
  });

  it('S9.1-S9.7 executes full E2E-14 flow: fields -> CSV Bronze -> mapping -> dry-run -> run w/ AI repair -> review queue -> Gold merge/unmerge/consent/DSR -> Segments -> rollback', async () => {
    // 1. Create dynamic fields (S9.1)
    for (const field of [
      {
        key: 'full_name',
        label: 'Họ tên',
        type: 'text',
        normalizer: 'name_vn',
        is_filterable: true,
      },
      {
        key: 'phone',
        label: 'SĐT',
        type: 'phone',
        normalizer: 'phone_vn',
        is_identifier: true,
        is_pii: true,
        is_filterable: true,
      },
      {
        key: 'email',
        label: 'Email',
        type: 'email',
        normalizer: 'email_lower',
        is_identifier: true,
        is_pii: true,
        is_filterable: true,
      },
      {
        key: 'tier',
        label: 'Hạng',
        type: 'select',
        options: ['standard', 'vip'],
        is_filterable: true,
      },
    ]) {
      await request(server())
        .post('/api/v1/cdp/fields')
        .set('Authorization', `Bearer ${adminToken}`)
        .send(field)
        .expect(201);
    }

    // 2. Upload CSV into Bronze (S9.2 / S9.3)
    const csvText = [
      'Họ tên,SĐT,Email,Hạng',
      'nguyễn văn an,O9O1 234 567,"an(at)acme,vn",vip',
      'trần thị bình,0912.345.678,binh@acme.vn,standard',
      'lê văn lỗi,"0chin,.214bốn",loi@acme.vn,vip',
    ].join('\n');

    const uploadRes = await request(server())
      .post('/api/v1/cdp/imports')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ filename: 'customers.csv', csv_text: csvText })
      .expect(201);
    const batchId = (uploadRes.body as ApiSuccess<{ batch: { id: string } }>).data.batch.id;

    // 3. Configure mapping + enable AI repair (S9.2 / S9.5)
    await request(server())
      .put(`/api/v1/cdp/imports/${batchId}/mapping`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        mapping: {
          'Họ tên': 'full_name',
          SĐT: 'phone',
          Email: 'email',
          Hạng: 'tier',
        },
        duplicate_policy: 'merge',
        default_consent_status: 'opted_in',
        default_consent_evidence: 'Imported with customer opt-in list',
        tags: ['dec_import'],
        enable_ai_repair: true,
      })
      .expect(200);

    // 4. Dry-run
    const dryRes = await request(server())
      .post(`/api/v1/cdp/imports/${batchId}/dry-run`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    const dryCounters = (
      dryRes.body as ApiSuccess<{ counters: { total_rows: number; needs_review: number } }>
    ).data.counters;
    expect(dryCounters.total_rows).toBe(3);
    expect(dryCounters.needs_review).toBeGreaterThanOrEqual(1);

    // 5. Run Bronze -> Silver -> Gold (AI repairs an(at)acme,vn -> an@acme.vn; holds 0chin,.214bốn in review!)
    const runRes = await request(server())
      .post(`/api/v1/cdp/imports/${batchId}/run`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    const runCounters = (
      runRes.body as ApiSuccess<{
        counters: { gold_created: number; needs_review: number; fixed_ai: number };
      }>
    ).data.counters;
    expect(runCounters.gold_created).toBe(2);
    expect(runCounters.needs_review).toBe(1);
    expect(runCounters.fixed_ai).toBe(1);

    // 6. Inspect Review Queue & resolve row 3 with corrected phone -> promotes 3rd Gold customer!
    const issuesRes = await request(server())
      .get(`/api/v1/cdp/imports/${batchId}/issues`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    const issues = (issuesRes.body as ApiSuccess<{ items: Array<{ id: string }> }>).data.items;
    expect(issues).toHaveLength(1);

    await request(server())
      .post(`/api/v1/cdp/review/${issues[0]!.id}/resolve`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ field_key: 'phone', action: 'override', override_value: '+84988777666' })
      .expect(200);

    // 7. Verify 3 active Gold customers, create VIP opted-in Segment, and preview count = 2
    const custRes = await request(server())
      .get('/api/v1/customers')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    const customers = (
      custRes.body as ApiSuccess<{
        items: Array<{ id: string; attributes: Record<string, unknown> }>;
      }>
    ).data.items;
    expect(customers).toHaveLength(3);

    const segRes = await request(server())
      .post('/api/v1/segments')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        name: 'VIP Opted-In Email',
        mode: 'dynamic',
        match: 'all',
        conditions: [
          { field: 'tier', op: 'eq', value: 'vip' },
          { field: 'email', op: 'consent_opted_in', value: 'marketing' },
        ],
      })
      .expect(201);
    const segmentId = (segRes.body as ApiSuccess<{ id: string }>).data.id;

    const prevRes = await request(server())
      .post(`/api/v1/segments/${segmentId}/preview`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect((prevRes.body as ApiSuccess<{ count: number }>).data.count).toBe(2);

    // 8. Merge & reversible 30-day Unmerge (S9.6)
    const primaryId = customers[0]!.id;
    const secondaryId = customers[1]!.id;
    await request(server())
      .post('/api/v1/customers/merge')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ primary_customer_id: primaryId, secondary_customer_id: secondaryId })
      .expect(200);

    await request(server())
      .post(`/api/v1/customers/${secondaryId}/unmerge`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);

    // 9. DSR erasure across Gold + Silver + Bronze (Nghị định 13/2023)
    const dsrRes = await request(server())
      .delete(`/api/v1/customers/${customers[2]!.id}/dsr-erase`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect((dsrRes.body as ApiSuccess<{ erased: boolean }>).data.erased).toBe(true);

    // 10. Batch rollback removes remaining Gold customers from this batch
    const rbRes = await request(server())
      .post(`/api/v1/cdp/imports/${batchId}/rollback`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect(
      (rbRes.body as ApiSuccess<{ rolled_back: boolean; gold_deleted: number }>).data.rolled_back,
    ).toBe(true);
  });
});
