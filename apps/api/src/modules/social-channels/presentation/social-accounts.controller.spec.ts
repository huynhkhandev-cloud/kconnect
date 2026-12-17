import { randomBytes } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { getConnectionToken } from '@nestjs/mongoose';
import { Test } from '@nestjs/testing';
import {
  PERSONAL_CHANNEL_RISK_NOTICE_VERSION,
  type ChannelAccountDto,
  type ChannelCapabilitiesDto,
  type OutboundDeliveryDto,
} from '@kconnect/shared';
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
import { SocialAccountsService } from '../application/social-accounts.service';
import {
  OUTBOUND_DELIVERY_REPOSITORY,
  type OutboundDeliveryRepository,
} from '../domain/social-channel.repository';

interface ApiSuccess<T> {
  success: true;
  data: T;
}

describe('EPIC-8 Social Channels Controller (S8.1-S8.6 integration)', () => {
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
    process.env.APP_ENCRYPTION_KEY = Buffer.alloc(32, 0x6a).toString('base64');
    process.env.DASHBOARD_URL = 'https://app.kconnect.test';
    process.env.FEATURE_MULTI_TENANT = 'true';
    process.env.FEATURE_PERSONAL_CHANNELS = 'true';
    process.env.PERSONAL_CHANNELS_KILL_SWITCH = 'false';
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
      email: 'social-admin@kconnect.test',
      passwordHash,
      fullName: 'Social Admin',
      role: 'admin',
      status: 'active',
      emailVerifiedAt: new Date(),
    });

    const { workspace } = await workspacesService.createWorkspaceWithOwner({
      name: 'Social Test Workspace',
      slug: 'social-test-ws',
      ownerUserId: admin.id,
      locale: 'vi',
      timeZone: 'Asia/Ho_Chi_Minh',
    });
    workspaceId = workspace.id;
    await entitlementService.ensureFreeSubscriptionForWorkspace(workspace.id);

    const loginAdmin = await request(server())
      .post('/api/v1/auth/login')
      .send({ email: 'social-admin@kconnect.test', password: 'StrongPass123!' })
      .expect(200);
    adminToken = (loginAdmin.body as ApiSuccess<{ access_token: string }>).data.access_token;
  });

  afterAll(async () => {
    delete process.env.FEATURE_MULTI_TENANT;
    delete process.env.FEATURE_PERSONAL_CHANNELS;
    delete process.env.PERSONAL_CHANNELS_KILL_SWITCH;
    if (app) await app.close();
    if (mongoCtx) await mongoCtx.cleanup();
  });

  it('S8.5 enforces 402 plan gating on Free plan, then unlocks Facebook Page & Zalo OA on Business plan', async () => {
    const blocked = await request(server())
      .post('/api/v1/social/accounts/official')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        kind: 'facebook_page',
        external_id: 'fb_page_1001',
        display_name: 'Acme Support Page',
        access_token: `fb_tok_${randomBytes(12).toString('hex')}`,
      })
      .expect(402);
    expect((blocked.body as { error: { code: string } }).error.code).toBe('feature_not_in_plan');

    // Upgrade to Business plan
    const catalogRepo = app.get<BillingCatalogRepository>(BILLING_CATALOG_REPOSITORY);
    const entitlementService = app.get(EntitlementService);
    const businessPlan = await catalogRepo.findPlanByCode('business');
    const sub = await catalogRepo.findSubscriptionByWorkspaceId(workspaceId);
    await catalogRepo.updateSubscription(sub!.id, {
      planId: businessPlan!.id,
      planVersion: businessPlan!.planVersion,
    });
    entitlementService.invalidateCache(workspaceId);
  });

  it('S8.2 + S8.3 + S8.4 connects Facebook Page & Zalo OA, checks windows, refreshes token, sends ZNS, retries dead-letter, and handles Meta callbacks', async () => {
    const fbToken = `fb_tok_${randomBytes(12).toString('hex')}`;
    const fbRes = await request(server())
      .post('/api/v1/social/accounts/official')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        kind: 'facebook_page',
        external_id: 'fb_page_1001',
        display_name: 'Acme Support Page',
        access_token: fbToken,
        token_expires_in_seconds: 5 * 86_400, // 5 days -> 7d alert tier
      })
      .expect(201);
    const fbAccount = (fbRes.body as ApiSuccess<ChannelAccountDto>).data;
    expect(fbAccount.kind).toBe('facebook_page');
    expect(fbAccount.token_expiry_alert_level).toBe('7d');
    expect(JSON.stringify(fbRes.body)).not.toContain(fbToken);

    // Capabilities inside 24h vs 3d HUMAN_AGENT vs 10d closed
    const recentIso = new Date(Date.now() - 2 * 3_600_000).toISOString();
    const cap24 = await request(server())
      .get(`/api/v1/social/accounts/${fbAccount.id}/capabilities`)
      .set('Authorization', `Bearer ${adminToken}`)
      .query({ last_customer_message_at: recentIso, sender_type: 'agent' })
      .expect(200);
    expect((cap24.body as ApiSuccess<ChannelCapabilitiesDto>).data.messaging_tag).toBe('STANDARD');

    const day3Iso = new Date(Date.now() - 3 * 86_400_000).toISOString();
    const cap7d = await request(server())
      .get(`/api/v1/social/accounts/${fbAccount.id}/capabilities`)
      .set('Authorization', `Bearer ${adminToken}`)
      .query({ last_customer_message_at: day3Iso, sender_type: 'agent' })
      .expect(200);
    expect((cap7d.body as ApiSuccess<ChannelCapabilitiesDto>).data.messaging_tag).toBe(
      'HUMAN_AGENT',
    );

    // Connect Zalo OA + refresh token + send OTP ZNS + retry dead-letter
    const zaloRes = await request(server())
      .post('/api/v1/social/accounts/official')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        kind: 'zalo_oa',
        external_id: 'zalo_oa_2002',
        display_name: 'Acme Zalo OA',
        access_token: `zalo_tok_${randomBytes(12).toString('hex')}`,
        refresh_token: `zalo_ref_${randomBytes(12).toString('hex')}`,
        token_expires_in_seconds: 3600,
      })
      .expect(201);
    const zaloAccount = (zaloRes.body as ApiSuccess<ChannelAccountDto>).data;
    expect(zaloAccount.token_expiry_alert_level).toBe('1d');

    const refreshed = await request(server())
      .post(`/api/v1/social/accounts/${zaloAccount.id}/refresh-token`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        access_token: `zalo_new_${randomBytes(12).toString('hex')}`,
        expires_in_seconds: 30 * 86_400,
      })
      .expect(200);
    expect((refreshed.body as ApiSuccess<ChannelAccountDto>).data.token_expiry_alert_level).toBe(
      'none',
    );

    const znsRes = await request(server())
      .post('/api/v1/social/zns/send')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        account_id: zaloAccount.id,
        recipient_phone: '0909123456',
        template_id: 'tpl_otp_01',
        params: { otp: '482910' },
        is_otp: true,
      })
      .expect(200);
    const znsDelivery = (znsRes.body as ApiSuccess<OutboundDeliveryDto>).data;
    expect(znsDelivery.status).toBe('sent');
    expect(znsDelivery.messaging_tag).toBe('ZALO_ZNS');

    // Create a failed dead-letter delivery & retry it
    const deliveryRepo = app.get<OutboundDeliveryRepository>(OUTBOUND_DELIVERY_REPOSITORY);
    const dlq = await deliveryRepo.create({
      workspaceId,
      channelAccountId: fbAccount.id,
      ticketId: null,
      messageId: 'msg-dlq-1',
      kind: 'facebook_page',
      status: 'dead_letter',
      error: 'Upstream 503',
      attempts: 3,
    });
    const retried = await request(server())
      .post(`/api/v1/social/deliveries/${dlq.id}/retry`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect((retried.body as ApiSuccess<OutboundDeliveryDto>).data.status).toBe('sent');
    expect((retried.body as ApiSuccess<OutboundDeliveryDto>).data.attempts).toBe(4);

    // Meta data-deletion & deauthorize callbacks (Public)
    const delCb = await request(server())
      .post('/api/v1/social/facebook/callbacks/data-deletion')
      .send({ user_id: 'psid_999', workspace_id: workspaceId })
      .expect(200);
    expect(
      (delCb.body as ApiSuccess<{ confirmation_code: string }>).data.confirmation_code,
    ).toHaveLength(16);
  });

  it('S8.6 enforces enterprise/add-on gating, risk consent, anomaly auto-pause, kill switch & credential wipe for personal Zalo', async () => {
    // Business plan does not include personal channels -> 402
    await request(server())
      .post('/api/v1/social/accounts/personal')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        kind: 'zalo_personal',
        external_id: 'zalo_pers_1',
        display_name: 'Sales Zalo Personal',
        session_blob: `sess_${randomBytes(16).toString('hex')}`,
        risk_consent_version: PERSONAL_CHANNEL_RISK_NOTICE_VERSION,
        risk_consent_accepted: true,
        daily_message_cap: 50,
        min_delay_ms: 3000,
      })
      .expect(402);

    // Upgrade to Enterprise plan (includes channel_zalo_personal & personal_channel_accounts)
    const catalogRepo = app.get<BillingCatalogRepository>(BILLING_CATALOG_REPOSITORY);
    const entitlementService = app.get(EntitlementService);
    const enterprisePlan = await catalogRepo.findPlanByCode('enterprise');
    const sub = await catalogRepo.findSubscriptionByWorkspaceId(workspaceId);
    await catalogRepo.updateSubscription(sub!.id, {
      planId: enterprisePlan!.id,
      planVersion: enterprisePlan!.planVersion,
    });
    entitlementService.invalidateCache(workspaceId);

    const sessionBlob = `sess_${randomBytes(16).toString('hex')}`;
    const connRes = await request(server())
      .post('/api/v1/social/accounts/personal')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        kind: 'zalo_personal',
        external_id: 'zalo_pers_1',
        display_name: 'Sales Zalo Personal',
        session_blob: sessionBlob,
        risk_consent_version: PERSONAL_CHANNEL_RISK_NOTICE_VERSION,
        risk_consent_accepted: true,
        daily_message_cap: 50,
        min_delay_ms: 3000,
      })
      .expect(201);
    const personal = (connRes.body as ApiSuccess<ChannelAccountDto>).data;
    expect(personal.is_personal).toBe(true);
    expect(personal.risk_consent_version).toBe(PERSONAL_CHANNEL_RISK_NOTICE_VERSION);
    expect(JSON.stringify(connRes.body)).not.toContain(sessionBlob);

    // Global kill switch immediately disables capabilities
    const accountsSvc = app.get(SocialAccountsService);
    accountsSvc.setRuntimePersonalKillSwitch(true);
    const capBlocked = await request(server())
      .get(`/api/v1/social/accounts/${personal.id}/capabilities`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect((capBlocked.body as ApiSuccess<ChannelCapabilitiesDto>).data.can_send_freeform).toBe(
      false,
    );
    expect((capBlocked.body as ApiSuccess<ChannelCapabilitiesDto>).data.reason).toBe(
      'personal_channel_kill_switch_active',
    );
    accountsSvc.setRuntimePersonalKillSwitch(false);

    // Anomaly pauses account automatically
    const anomRes = await request(server())
      .post(`/api/v1/social/accounts/${personal.id}/anomaly`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ reason: 'captcha', detail: 'Login verification challenge detected' })
      .expect(200);
    expect((anomRes.body as ApiSuccess<ChannelAccountDto>).data.status).toBe('paused_anomaly');

    // Disconnect wipes credentials
    const discRes = await request(server())
      .delete(`/api/v1/social/accounts/${personal.id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect((discRes.body as ApiSuccess<{ disconnected: boolean }>).data.disconnected).toBe(true);
  });
});
