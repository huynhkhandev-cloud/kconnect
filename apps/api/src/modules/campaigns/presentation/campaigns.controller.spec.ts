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
import { CAMPAIGN_MAIL_PROVIDER } from '../domain/campaign-mail.port';
import { DefaultCampaignMailAdapter } from '../infrastructure/mail/campaign-mail.adapter';

interface ApiSuccess<T> {
  success: true;
  data: T;
}

describe('EPIC-10 Marketing Campaigns E2E-15 (templates, domains, preflight, send, webhooks, unsubscribe)', () => {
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
    process.env.APP_ENCRYPTION_KEY = Buffer.alloc(32, 0x8c).toString('base64');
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
      email: 'cmp-admin@kconnect.test',
      passwordHash,
      fullName: 'Campaign Admin',
      role: 'admin',
      status: 'active',
      emailVerifiedAt: new Date(),
    });

    const { workspace } = await workspacesService.createWorkspaceWithOwner({
      name: 'Campaign Test Workspace',
      slug: 'cmp-test-ws',
      ownerUserId: admin.id,
      locale: 'vi',
      timeZone: 'Asia/Ho_Chi_Minh',
    });
    workspaceId = workspace.id;
    await entitlementService.ensureFreeSubscriptionForWorkspace(workspace.id);

    const login = await request(server())
      .post('/api/v1/auth/login')
      .send({ email: 'cmp-admin@kconnect.test', password: 'StrongPass123!' })
      .expect(200);
    adminToken = (login.body as ApiSuccess<{ access_token: string }>).data.access_token;
  });

  afterAll(async () => {
    delete process.env.FEATURE_MULTI_TENANT;
    if (app) await app.close();
    if (mongoCtx) await mongoCtx.cleanup();
  });

  it('S10.8 enforces 402 plan gating on Free plan, then unlocks campaigns on Enterprise plan', async () => {
    const blocked = await request(server())
      .get('/api/v1/campaigns')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(402);
    expect((blocked.body as { error: { code: string } }).error.code).toBe('feature_not_in_plan');

    // Upgrade to Enterprise plan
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

  it('E2E-15: verify domain -> build email -> import CDP segment -> preflight -> send -> webhook stats -> public unsubscribe suppresses next campaign', async () => {
    // 1. Seed 2 CDP opted-in customers via CDP import + create segment
    for (const f of [
      { key: 'full_name', label: 'Name', type: 'text', is_filterable: true },
      { key: 'email', label: 'Email', type: 'email', is_identifier: true, is_pii: true },
    ]) {
      await request(server())
        .post('/api/v1/cdp/fields')
        .set('Authorization', `Bearer ${adminToken}`)
        .send(f)
        .expect(201);
    }

    const impRes = await request(server())
      .post('/api/v1/cdp/imports')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        filename: 'audience.csv',
        csv_text: 'Name,Email\nAlice,alice@acme.vn\nBob,bob@acme.vn\n',
      })
      .expect(201);
    const batchId = (impRes.body as ApiSuccess<{ batch: { id: string } }>).data.batch.id;

    await request(server())
      .put(`/api/v1/cdp/imports/${batchId}/mapping`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        mapping: { Name: 'full_name', Email: 'email' },
        default_consent_status: 'opted_in',
        default_consent_evidence: 'Newsletter signup',
      })
      .expect(200);

    await request(server())
      .post(`/api/v1/cdp/imports/${batchId}/run`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);

    const segRes = await request(server())
      .post('/api/v1/segments')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ name: 'All Email Audience', mode: 'dynamic', match: 'all', conditions: [] })
      .expect(201);
    const segmentId = (segRes.body as ApiSuccess<{ id: string }>).data.id;

    // 2. Create & verify sending domain
    const domRes = await request(server())
      .post('/api/v1/sending-domains')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ domain: 'mail.acme.vn' })
      .expect(201);
    const domainId = (domRes.body as ApiSuccess<{ id: string }>).data.id;

    await request(server())
      .post(`/api/v1/sending-domains/${domainId}/verify`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);

    // 3. Create block-based email template
    const tplRes = await request(server())
      .post('/api/v1/templates')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        channel: 'email',
        name: 'Year-End Sale',
        subject: 'Hello {{customer.full_name|Friend}}, 20% Off!',
        blocks: [
          {
            type: 'text',
            content: 'Hi {{customer.full_name|Friend}}, enjoy 20% off.',
            align: 'left',
          },
          {
            type: 'button',
            label: 'Shop Now',
            url: 'https://acme.vn/sale',
            background_color: '#2563eb',
          },
          { type: 'footer', company_name: 'Acme VN', address: 'HCMC' },
        ],
      })
      .expect(201);
    const templateId = (tplRes.body as ApiSuccess<{ id: string }>).data.id;

    // 4. Create campaign, run preflight & send
    const cmpRes = await request(server())
      .post('/api/v1/campaigns')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        name: 'Dec Email Blast',
        channel: 'email',
        template_id: templateId,
        segment_id: segmentId,
        sending_domain_id: domainId,
      })
      .expect(201);
    const campaignId = (cmpRes.body as ApiSuccess<{ id: string }>).data.id;

    const preflightRes = await request(server())
      .post(`/api/v1/campaigns/${campaignId}/preflight`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect((preflightRes.body as ApiSuccess<{ eligible: number }>).data.eligible).toBe(2);

    const sendRes = await request(server())
      .post(`/api/v1/campaigns/${campaignId}/send`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect((sendRes.body as ApiSuccess<{ totals: { sent: number } }>).data.totals.sent).toBe(2);

    // 5. Provider webhook updates delivered/opened stats
    const mailAdapter = app.get<DefaultCampaignMailAdapter>(CAMPAIGN_MAIL_PROVIDER);
    expect(mailAdapter.sentLog.length).toBe(2);
    const firstMsg = mailAdapter.sentLog[0]!;

    await request(server())
      .post('/api/v1/campaigns/webhooks/provider')
      .send({ provider_message_id: firstMsg.providerMessageId, event: 'delivered' })
      .expect(200);
    await request(server())
      .post('/api/v1/campaigns/webhooks/provider')
      .send({ provider_message_id: firstMsg.providerMessageId, event: 'opened' })
      .expect(200);

    const statsRes = await request(server())
      .get(`/api/v1/campaigns/${campaignId}/stats`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    const stats = (
      statsRes.body as ApiSuccess<{ campaign: { totals: { delivered: number; opened: number } } }>
    ).data.campaign.totals;
    expect(stats.delivered).toBe(1);
    expect(stats.opened).toBe(1);

    // 6. Customer clicks public unsubscribe link (/api/v1/u/:token) -> suppresses them in next campaign!
    const unsubToken = firstMsg.listUnsubscribeUrl.split('/u/')[1]!;
    await request(server()).post(`/api/v1/u/${unsubToken}`).expect(200);

    const cmp2Res = await request(server())
      .post('/api/v1/campaigns')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        name: 'Follow-Up Email Blast',
        channel: 'email',
        template_id: templateId,
        segment_id: segmentId,
        sending_domain_id: domainId,
      })
      .expect(201);
    const cmp2Id = (cmp2Res.body as ApiSuccess<{ id: string }>).data.id;

    const pre2Res = await request(server())
      .post(`/api/v1/campaigns/${cmp2Id}/preflight`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    const pre2 = (pre2Res.body as ApiSuccess<{ eligible: number; skipped_suppressed: number }>)
      .data;
    expect(pre2.eligible).toBe(1);
    expect(pre2.skipped_suppressed).toBe(1);
  });
});
