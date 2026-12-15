import { randomBytes } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type {
  AuthTokensResponse,
  CategoryResponse,
  ChannelResponse,
  ContactResponse,
  CustomFieldDefinitionResponse,
  TagResponse,
  TeamResponse,
  TicketResponse,
} from '@kconnect/shared';
import request from 'supertest';
import type { App } from 'supertest/types';
import { AppModule } from '../../../app.module';
import { configureApplication } from '../../../bootstrap.util';
import { MAIL_PORT, type MailPort } from '../../../common/mail/mail.port';
import {
  startTestMongoReplSet,
  type TestMongoContext,
} from '../../../../test/helpers/mongo-replset.util';
import { PasswordHasherService } from '../../auth';
import { USER_REPOSITORY, type UserRepository } from '../../users';

interface ApiSuccess<T> {
  success: true;
  data: T;
  error: null;
  meta: { request_id: string };
}

interface ApiFailure {
  success: false;
  data: null;
  error: { code: string; message: string; details?: Array<{ field: string; issue: string }> };
}

describe('S2.1 Categories (tree), Tags & Custom Field Definitions integration suite', () => {
  jest.setTimeout(60_000);

  let mongo: TestMongoContext;
  let app: INestApplication<App>;
  let restoreEnv: () => void;

  let adminToken: string;
  let managerToken: string;
  let agentToken: string;
  let teamId: string;
  let channelId: string;
  let contactId: string;

  let ipSeq = 1;
  const nextIp = (): string => `10.51.0.${ipSeq++}`;

  async function loginAs(email: string, password: string): Promise<string> {
    const res = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .set('X-Forwarded-For', nextIp())
      .send({ email, password })
      .expect(200);
    return (res.body as ApiSuccess<AuthTokensResponse>).data.access_token;
  }

  beforeAll(async () => {
    mongo = await startTestMongoReplSet();
    const prevEnv: Record<string, string | undefined> = {};
    const nextEnv: Record<string, string> = {
      NODE_ENV: 'test',
      PORT: '4000',
      API_PUBLIC_URL: 'http://localhost:4000',
      DASHBOARD_URL: 'http://localhost:3000',
      MONGODB_URI: mongo.uri,
      MONGODB_DB_NAME: mongo.dbName,
      JWT_ACCESS_SECRET: randomBytes(32).toString('hex'),
      JWT_ACCESS_TTL_SECONDS: '900',
      REFRESH_TOKEN_TTL_DAYS: '7',
      APP_ENCRYPTION_KEY: randomBytes(32).toString('base64'),
      RATE_LIMIT_LOGIN_PER_MIN: '50',
      RATE_LIMIT_GENERAL_PER_MIN: '600',
      LOG_LEVEL: 'silent',
      TRUST_PROXY: 'true',
    };
    for (const [k, v] of Object.entries(nextEnv)) {
      prevEnv[k] = process.env[k];
      process.env[k] = v;
    }
    restoreEnv = () => {
      for (const [k, v] of Object.entries(prevEnv)) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
    };

    const noopMail: MailPort = { send: () => Promise.resolve() };
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(MAIL_PORT)
      .useValue(noopMail)
      .compile();

    app = moduleRef.createNestApplication();
    configureApplication(app);
    await app.init();

    const userRepo = app.get<UserRepository>(USER_REPOSITORY);
    const hasher = app.get(PasswordHasherService);
    const pw = await hasher.hash('ClassificationPass#2026!');

    const admin = await userRepo.create({
      email: 'admin@s21.test',
      passwordHash: pw,
      fullName: 'Admin S21',
      role: 'admin',
      status: 'active',
    });
    const manager = await userRepo.create({
      email: 'manager@s21.test',
      passwordHash: pw,
      fullName: 'Manager S21',
      role: 'manager',
      status: 'active',
    });
    const agent = await userRepo.create({
      email: 'agent@s21.test',
      passwordHash: pw,
      fullName: 'Agent S21',
      role: 'agent',
      status: 'active',
    });

    adminToken = await loginAs(admin.email, 'ClassificationPass#2026!');
    managerToken = await loginAs(manager.email, 'ClassificationPass#2026!');
    agentToken = await loginAs(agent.email, 'ClassificationPass#2026!');

    const teamRes = await request(app.getHttpServer())
      .post('/api/v1/teams')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ name: 'Billing Team' })
      .expect(201);
    teamId = (teamRes.body as ApiSuccess<TeamResponse>).data.id;

    await request(app.getHttpServer())
      .put(`/api/v1/teams/${teamId}/members`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ members: [{ user_id: agent.id, role: 'member' }] })
      .expect(200);

    const chRes = await request(app.getHttpServer())
      .post('/api/v1/channels')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        name: 'Web Chat',
        type: 'web_chat',
        allowed_origins: ['https://shop.example.com'],
        default_team_id: teamId,
      })
      .expect(201);
    channelId = (chRes.body as ApiSuccess<ChannelResponse>).data.id;

    const ctRes = await request(app.getHttpServer())
      .post('/api/v1/contacts')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ name: 'Linh Customer', email: 'linh@example.com' })
      .expect(201);
    contactId = (ctRes.body as ApiSuccess<ContactResponse>).data.id;
  });

  afterAll(async () => {
    await app.close();
    await mongo.cleanup();
    restoreEnv();
  });

  it('T2.1.1 enforces category tree max depth 3, unique (parent_id, slug), reorder & delete guards', async () => {
    // Agent cannot create category
    await request(app.getHttpServer())
      .post('/api/v1/categories')
      .set('Authorization', `Bearer ${agentToken}`)
      .send({ name: 'Forbidden Cat' })
      .expect(403);

    // Depth 1
    const rootRes = await request(app.getHttpServer())
      .post('/api/v1/categories')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ name: 'Billing', default_team_id: teamId, position: 1 })
      .expect(201);
    const root = (rootRes.body as ApiSuccess<CategoryResponse>).data;
    expect(root.depth).toBe(1);
    expect(root.slug).toBe('billing');
    expect(root.default_team_id).toBe(teamId);

    // Duplicate (parent_id=null, slug='billing') rejected 409
    const dupRes = await request(app.getHttpServer())
      .post('/api/v1/categories')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ name: 'Billing', slug: 'billing' })
      .expect(409);
    expect((dupRes.body as ApiFailure).error.code).toBe('duplicate_resource');

    // Depth 2
    const lvl2Res = await request(app.getHttpServer())
      .post('/api/v1/categories')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ name: 'Refunds', parent_id: root.id, position: 0 })
      .expect(201);
    const lvl2 = (lvl2Res.body as ApiSuccess<CategoryResponse>).data;
    expect(lvl2.depth).toBe(2);

    // Depth 3
    const lvl3Res = await request(app.getHttpServer())
      .post('/api/v1/categories')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ name: 'Chargeback', parent_id: lvl2.id, position: 0 })
      .expect(201);
    const lvl3 = (lvl3Res.body as ApiSuccess<CategoryResponse>).data;
    expect(lvl3.depth).toBe(3);

    // Depth 4 rejected 422
    const lvl4Res = await request(app.getHttpServer())
      .post('/api/v1/categories')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ name: 'Too Deep', parent_id: lvl3.id })
      .expect(422);
    expect((lvl4Res.body as ApiFailure).error.code).toBe('business_rule_violated');

    // Reorder: cycle rejected 422
    await request(app.getHttpServer())
      .put('/api/v1/categories/reorder')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        items: [{ id: root.id, parent_id: lvl3.id, position: 0 }],
      })
      .expect(422);

    // Delete parent while children exist -> 422
    await request(app.getHttpServer())
      .delete(`/api/v1/categories/${lvl2.id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(422);

    // Delete leaf -> 200
    await request(app.getHttpServer())
      .delete(`/api/v1/categories/${lvl3.id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);

    // Agent can list remaining categories
    const listRes = await request(app.getHttpServer())
      .get('/api/v1/categories')
      .set('Authorization', `Bearer ${agentToken}`)
      .expect(200);
    const cats = (listRes.body as ApiSuccess<CategoryResponse[]>).data;
    expect(cats.map((c) => c.id)).toEqual(expect.arrayContaining([root.id, lvl2.id]));
    expect(cats.find((c) => c.id === lvl3.id)).toBeUndefined();
  });

  it('T2.1.2 enforces tag RBAC (manager+), uniqueness, ticket tag limit & filtering', async () => {
    // Agent cannot create tag
    await request(app.getHttpServer())
      .post('/api/v1/tags')
      .set('Authorization', `Bearer ${agentToken}`)
      .send({ name: 'VIP' })
      .expect(403);

    // Manager creates tag
    const tagRes = await request(app.getHttpServer())
      .post('/api/v1/tags')
      .set('Authorization', `Bearer ${managerToken}`)
      .send({ name: 'VIP Customer', color: '#f59e0b' })
      .expect(201);
    const vipTag = (tagRes.body as ApiSuccess<TagResponse>).data;
    expect(vipTag.slug).toBe('vip-customer');
    expect(vipTag.color).toBe('#f59e0b');

    // Duplicate slug -> 409
    await request(app.getHttpServer())
      .post('/api/v1/tags')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ name: 'VIP Customer' })
      .expect(409);

    // Ticket with >20 tags rejected 400
    const tooManyTags = Array.from(
      { length: 21 },
      (_, idx) => `${idx.toString(16).padStart(24, 'a')}`,
    );
    await request(app.getHttpServer())
      .post('/api/v1/tickets')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        contact_id: contactId,
        channel_id: channelId,
        subject: 'Too many tags',
        message: 'Testing tag cap',
        tag_ids: tooManyTags,
      })
      .expect(400);

    // Create ticket with VIP tag and filter by tag_ids
    const tRes = await request(app.getHttpServer())
      .post('/api/v1/tickets')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        contact_id: contactId,
        channel_id: channelId,
        subject: 'VIP order issue',
        message: 'Need help',
        tag_ids: [vipTag.id],
      })
      .expect(201);
    const ticket = (tRes.body as ApiSuccess<TicketResponse>).data;
    expect(ticket.tag_ids).toEqual([vipTag.id]);

    const filteredRes = await request(app.getHttpServer())
      .get(`/api/v1/tickets?tag_ids=${vipTag.id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    const filtered = (filteredRes.body as ApiSuccess<TicketResponse[]>).data;
    expect(filtered.some((t) => t.id === ticket.id)).toBe(true);
  });

  it('T2.1.3 validates custom fields on write and blocks resolving ticket when required-on-resolve is missing', async () => {
    // Define required-on-resolve ticket field + select ticket field
    const field1Res = await request(app.getHttpServer())
      .post('/api/v1/custom-fields')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        entity: 'ticket',
        key: 'resolution_code',
        label: 'Resolution Code',
        type: 'select',
        options: ['fixed', 'duplicate', 'wont_fix'],
        is_required: false,
        is_required_on_resolve: true,
      })
      .expect(201);
    const field1 = (field1Res.body as ApiSuccess<CustomFieldDefinitionResponse>).data;
    expect(field1.key).toBe('resolution_code');

    // Define numeric contact field
    await request(app.getHttpServer())
      .post('/api/v1/custom-fields')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        entity: 'contact',
        key: 'account_seats',
        label: 'Account Seats',
        type: 'number',
      })
      .expect(201);

    // Contact update with invalid number fails validation
    await request(app.getHttpServer())
      .patch(`/api/v1/contacts/${contactId}`)
      .set('Authorization', `Bearer ${agentToken}`)
      .send({ custom_fields: { account_seats: 'fifty' } })
      .expect(400);

    // Contact update with valid number + opaque key succeeds & preserves opaque key verbatim
    const updatedContactRes = await request(app.getHttpServer())
      .patch(`/api/v1/contacts/${contactId}`)
      .set('Authorization', `Bearer ${agentToken}`)
      .send({ custom_fields: { account_seats: 50, UntransformedKey: 'ok' } })
      .expect(200);
    const updatedContact = (updatedContactRes.body as ApiSuccess<ContactResponse>).data;
    expect(updatedContact.custom_fields).toEqual({
      account_seats: 50,
      UntransformedKey: 'ok',
    });

    // Create ticket without resolution_code (allowed since only required_on_resolve)
    const createRes = await request(app.getHttpServer())
      .post('/api/v1/tickets')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        contact_id: contactId,
        channel_id: channelId,
        subject: 'Resolve validation test',
        message: 'Hello',
      })
      .expect(201);
    const ticket = (createRes.body as ApiSuccess<TicketResponse>).data;

    // Move to open first
    await request(app.getHttpServer())
      .post(`/api/v1/tickets/${ticket.id}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'open' })
      .expect(200);

    // Attempt resolve without resolution_code -> 400 validation_failed
    const failResolve = await request(app.getHttpServer())
      .post(`/api/v1/tickets/${ticket.id}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'resolved' })
      .expect(400);
    expect((failResolve.body as ApiFailure).error.code).toBe('validation_failed');
    expect((failResolve.body as ApiFailure).error.details?.[0]?.field).toBe(
      'custom_fields.resolution_code',
    );

    // Fill invalid select option -> 400
    await request(app.getHttpServer())
      .patch(`/api/v1/tickets/${ticket.id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ custom_fields: { resolution_code: 'unknown_option' } })
      .expect(400);

    // Fill valid resolution_code -> 200, then resolve -> 200
    await request(app.getHttpServer())
      .patch(`/api/v1/tickets/${ticket.id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ custom_fields: { resolution_code: 'fixed' } })
      .expect(200);

    const okResolve = await request(app.getHttpServer())
      .post(`/api/v1/tickets/${ticket.id}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'resolved' })
      .expect(200);
    expect((okResolve.body as ApiSuccess<TicketResponse>).data.status).toBe('resolved');

    // App setting update (routing.default_team_id)
    const appSettingRes = await request(app.getHttpServer())
      .put('/api/v1/app-settings/routing.default_team_id')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ value: teamId })
      .expect(200);
    expect((appSettingRes.body as ApiSuccess<{ key: string; value: string }>).data.value).toBe(
      teamId,
    );
  });
});
