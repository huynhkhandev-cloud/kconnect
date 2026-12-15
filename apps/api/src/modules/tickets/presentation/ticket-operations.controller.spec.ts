import { randomBytes } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type {
  AuthTokensResponse,
  BulkTicketsResponse,
  ChannelResponse,
  ContactResponse,
  SavedViewResponse,
  TagResponse,
  TeamResponse,
  TicketMessageResponse,
  TicketResponse,
  WidgetSessionResponse,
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

describe('S2.7 Ticket search, saved views, bulk actions, ticket/contact merge & contact block suite', () => {
  jest.setTimeout(60_000);

  let mongo: TestMongoContext;
  let app: INestApplication<App>;
  let restoreEnv: () => void;

  let adminToken: string;
  let managerToken: string;
  let agentToken: string;
  let teamId: string;
  let channelId: string;
  let channelToken: string;

  let ipSeq = 1;
  const nextIp = (): string => `10.57.0.${ipSeq++}`;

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
    const pw = await hasher.hash('OpsPass#2026!');

    const admin = await userRepo.create({
      email: 'admin@s27.test',
      passwordHash: pw,
      fullName: 'Admin S27',
      role: 'admin',
      status: 'active',
    });
    const manager = await userRepo.create({
      email: 'manager@s27.test',
      passwordHash: pw,
      fullName: 'Manager S27',
      role: 'manager',
      status: 'active',
    });
    const agent = await userRepo.create({
      email: 'agent@s27.test',
      passwordHash: pw,
      fullName: 'Agent S27',
      role: 'agent',
      status: 'active',
    });

    adminToken = await loginAs(admin.email, 'OpsPass#2026!');
    managerToken = await loginAs(manager.email, 'OpsPass#2026!');
    agentToken = await loginAs(agent.email, 'OpsPass#2026!');

    const teamRes = await request(app.getHttpServer())
      .post('/api/v1/teams')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ name: 'Ops Team' })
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
        name: 'Ops Web',
        type: 'web_chat',
        allowed_origins: ['https://ops.example.com'],
        default_team_id: teamId,
      })
      .expect(201);
    const ch = (chRes.body as ApiSuccess<ChannelResponse>).data;
    channelId = ch.id;
    channelToken = ch.public_token;
  });

  afterAll(async () => {
    await app.close();
    await mongo.cleanup();
    restoreEnv();
  });

  it('T2.7.1 & T2.7.2: searches tickets by subject/code/contact email and enforces saved views RBAC', async () => {
    const cRes = await request(app.getHttpServer())
      .post('/api/v1/contacts')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ name: 'Minh Quang', email: 'minhquang.unique@example.com' })
      .expect(201);
    const contact = (cRes.body as ApiSuccess<ContactResponse>).data;

    const tRes = await request(app.getHttpServer())
      .post('/api/v1/tickets')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        contact_id: contact.id,
        channel_id: channelId,
        subject: 'Invoice discrepancy Q4',
        message: 'Special search phrase',
      })
      .expect(201);
    const ticket = (tRes.body as ApiSuccess<TicketResponse>).data;

    // Search by contact email finds the ticket
    const byEmail = await request(app.getHttpServer())
      .get('/api/v1/tickets?q=minhquang.unique@example.com')
      .set('Authorization', `Bearer ${agentToken}`)
      .expect(200);
    expect(
      (byEmail.body as ApiSuccess<TicketResponse[]>).data.some((t) => t.id === ticket.id),
    ).toBe(true);

    // Search by ticket code finds the ticket
    const byCode = await request(app.getHttpServer())
      .get(`/api/v1/tickets?q=${ticket.code}`)
      .set('Authorization', `Bearer ${agentToken}`)
      .expect(200);
    expect((byCode.body as ApiSuccess<TicketResponse[]>).data[0]?.id).toBe(ticket.id);

    // Saved views: agent creates personal view, denied global view
    const personalRes = await request(app.getHttpServer())
      .post('/api/v1/saved-views')
      .set('Authorization', `Bearer ${agentToken}`)
      .send({
        name: 'My Urgent Queue',
        scope: 'personal',
        filters: { view: 'mine', priority: ['urgent'] },
      })
      .expect(201);
    const personalView = (personalRes.body as ApiSuccess<SavedViewResponse>).data;
    expect(personalView.scope).toBe('personal');

    await request(app.getHttpServer())
      .post('/api/v1/saved-views')
      .set('Authorization', `Bearer ${agentToken}`)
      .send({
        name: 'Forbidden Global',
        scope: 'global',
        filters: { view: 'all' },
      })
      .expect(403);

    const globalRes = await request(app.getHttpServer())
      .post('/api/v1/saved-views')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        name: 'All High Priority',
        scope: 'global',
        filters: { priority: ['high', 'urgent'] },
      })
      .expect(201);
    const globalView = (globalRes.body as ApiSuccess<SavedViewResponse>).data;

    const visibleRes = await request(app.getHttpServer())
      .get('/api/v1/saved-views')
      .set('Authorization', `Bearer ${agentToken}`)
      .expect(200);
    const visibleIds = (visibleRes.body as ApiSuccess<SavedViewResponse[]>).data.map((v) => v.id);
    expect(visibleIds).toEqual(expect.arrayContaining([personalView.id, globalView.id]));
  });

  it('T2.7.3 & T2.7.4: executes idempotent bulk actions, merges tickets and contacts, and silently drops blocked visitor messages', async () => {
    const tagRes = await request(app.getHttpServer())
      .post('/api/v1/tags')
      .set('Authorization', `Bearer ${managerToken}`)
      .send({ name: 'Escalated', color: '#ef4444' })
      .expect(201);
    const tag = (tagRes.body as ApiSuccess<TagResponse>).data;

    const c1Res = await request(app.getHttpServer())
      .post('/api/v1/contacts')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ name: 'Primary Contact', email: 'primary.merge@example.com' })
      .expect(201);
    const c1 = (c1Res.body as ApiSuccess<ContactResponse>).data;

    const c2Res = await request(app.getHttpServer())
      .post('/api/v1/contacts')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ name: 'Duplicate Contact', phone: '+84901234567' })
      .expect(201);
    const c2 = (c2Res.body as ApiSuccess<ContactResponse>).data;

    const t1 = (
      (
        await request(app.getHttpServer())
          .post('/api/v1/tickets')
          .set('Authorization', `Bearer ${adminToken}`)
          .send({
            contact_id: c1.id,
            channel_id: channelId,
            subject: 'Main ticket',
            message: 'Primary thread message',
          })
          .expect(201)
      ).body as ApiSuccess<TicketResponse>
    ).data;

    const t2 = (
      (
        await request(app.getHttpServer())
          .post('/api/v1/tickets')
          .set('Authorization', `Bearer ${adminToken}`)
          .send({
            contact_id: c2.id,
            channel_id: channelId,
            subject: 'Duplicate ticket',
            message: 'Secondary thread message to merge',
          })
          .expect(201)
      ).body as ApiSuccess<TicketResponse>
    ).data;

    // Regular agent denied bulk action
    await request(app.getHttpServer())
      .post('/api/v1/tickets/bulk')
      .set('Authorization', `Bearer ${agentToken}`)
      .send({
        ticket_ids: [t1.id, t2.id],
        action: 'priority',
        params: { priority: 'high' },
      })
      .expect(403);

    // Manager runs bulk add_tag with Idempotency-Key -> replay returns idempotency_replayed: true
    const bulk1 = (
      (
        await request(app.getHttpServer())
          .post('/api/v1/tickets/bulk')
          .set('Authorization', `Bearer ${managerToken}`)
          .set('Idempotency-Key', 'bulk-key-001')
          .send({
            ticket_ids: [t1.id, t2.id],
            action: 'add_tag',
            params: { tag_id: tag.id },
          })
          .expect(200)
      ).body as ApiSuccess<BulkTicketsResponse>
    ).data;
    expect(bulk1.updated_count).toBe(2);
    expect(bulk1.idempotency_replayed).toBe(false);

    const bulk2 = (
      (
        await request(app.getHttpServer())
          .post('/api/v1/tickets/bulk')
          .set('Authorization', `Bearer ${managerToken}`)
          .set('Idempotency-Key', 'bulk-key-001')
          .send({
            ticket_ids: [t1.id, t2.id],
            action: 'add_tag',
            params: { tag_id: tag.id },
          })
          .expect(200)
      ).body as ApiSuccess<BulkTicketsResponse>
    ).data;
    expect(bulk2.idempotency_replayed).toBe(true);

    // Merge t2 into t1 -> messages moved, t2 closed with merged_into_ticket_id = t1.id
    await request(app.getHttpServer())
      .post(`/api/v1/tickets/${t2.id}/merge`)
      .set('Authorization', `Bearer ${managerToken}`)
      .send({ target_ticket_id: t1.id })
      .expect(200);

    const sourceAfter = (
      (
        await request(app.getHttpServer())
          .get(`/api/v1/tickets/${t2.id}`)
          .set('Authorization', `Bearer ${managerToken}`)
          .expect(200)
      ).body as ApiSuccess<TicketResponse>
    ).data;
    expect(sourceAfter.status).toBe('closed');
    expect(sourceAfter.merged_into_ticket_id).toBe(t1.id);

    const targetMsgs = (
      (
        await request(app.getHttpServer())
          .get(`/api/v1/tickets/${t1.id}/messages`)
          .set('Authorization', `Bearer ${managerToken}`)
          .expect(200)
      ).body as ApiSuccess<TicketMessageResponse[]>
    ).data;
    expect(targetMsgs.some((m) => m.content === 'Secondary thread message to merge')).toBe(true);

    // Merge contact c2 into c1 -> phone carried over, c2 soft-deleted
    const mergedContact = (
      (
        await request(app.getHttpServer())
          .post(`/api/v1/contacts/${c1.id}/merge`)
          .set('Authorization', `Bearer ${managerToken}`)
          .send({ source_contact_id: c2.id })
          .expect(200)
      ).body as ApiSuccess<ContactResponse>
    ).data;
    expect(mergedContact.phone).toBe('+84901234567');

    await request(app.getHttpServer())
      .get(`/api/v1/contacts/${c2.id}`)
      .set('Authorization', `Bearer ${managerToken}`)
      .expect(404);

    // Contact block -> widget visitor message silently accepted without creating any ticket!
    const sessionRes = await request(app.getHttpServer())
      .post('/api/v1/widget/sessions')
      .set('Origin', 'https://ops.example.com')
      .send({
        channel_token: channelToken,
        visitor_id: 'blocked-vis-001',
        page: { url: 'https://ops.example.com/' },
      })
      .expect(200);
    const widgetSession = (sessionRes.body as ApiSuccess<WidgetSessionResponse>).data;

    await request(app.getHttpServer())
      .patch(`/api/v1/contacts/${widgetSession.contact.id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ is_blocked: true })
      .expect(200);

    await request(app.getHttpServer())
      .post('/api/v1/widget/tickets/current/messages')
      .set('Origin', 'https://ops.example.com')
      .set('X-Widget-Session', widgetSession.session_token)
      .send({ content: 'Spam flood message', client_message_id: 'spam-1' })
      .expect(201);

    // Verify NO real ticket was created for the blocked contact
    const blockedTickets = (
      (
        await request(app.getHttpServer())
          .get(`/api/v1/tickets?contact_id=${widgetSession.contact.id}`)
          .set('Authorization', `Bearer ${adminToken}`)
          .expect(200)
      ).body as ApiSuccess<TicketResponse[]>
    ).data;
    expect(blockedTickets).toHaveLength(0);
  });
});
