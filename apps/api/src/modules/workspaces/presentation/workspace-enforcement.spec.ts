import { randomBytes, randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import {
  createChannelRequestSchema,
  type WidgetSessionResponse,
  type WorkspaceStatus,
} from '@kconnect/shared';
import { Types } from 'mongoose';
import request from 'supertest';
import {
  startTestMongoReplSet,
  type TestMongoContext,
} from '../../../../test/helpers/mongo-replset.util';
import { AppModule } from '../../../app.module';
import { configureApplication } from '../../../bootstrap.util';
import { MAIL_PORT } from '../../../common/mail/mail.port';
import { TenantContext } from '../../../common/tenancy/tenant-context.util';
import { AuthService } from '../../auth';
import {
  EntitlementService,
  BILLING_CATALOG_REPOSITORY,
  type BillingCatalogRepository,
} from '../../billing';
import { ChannelsService } from '../../channels';
import { InboundEmailRetryJob, signEmailWebhookPayload } from '../../email-channel';
import { USER_REPOSITORY, type UserRepository } from '../../users';
import { WorkspacesService } from '../application/workspaces.service';
import { WORKSPACE_REPOSITORY, type WorkspaceRepository } from '../domain/workspace.repository';

describe('Workspace enforcement across HTTP, widget and email', () => {
  jest.setTimeout(60000);
  const before = { ...process.env };
  const secret = randomBytes(32).toString('hex');
  let app: INestApplication;
  let db: TestMongoContext;
  let workspaces: WorkspaceRepository;
  const server = () => app.getHttpServer() as Parameters<typeof request>[0];

  beforeAll(async () => {
    db = await startTestMongoReplSet();
    Object.assign(process.env, {
      NODE_ENV: 'test',
      MONGODB_URI: db.uri,
      MONGODB_DB_NAME: db.dbName,
      JWT_ACCESS_SECRET: randomBytes(32).toString('hex'),
      APP_ENCRYPTION_KEY: randomBytes(32).toString('base64'),
      FEATURE_MULTI_TENANT: 'true',
      FEATURE_EMAIL_CHANNEL: 'true',
      ENABLE_SCHEDULED_JOBS: 'false',
    });
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(MAIL_PORT)
      .useValue({ send: () => Promise.resolve() })
      .compile();
    app = moduleRef.createNestApplication({ logger: false });
    configureApplication(app);
    await app.init();
    workspaces = app.get(WORKSPACE_REPOSITORY);
  });
  afterAll(async () => {
    await app?.close();
    await db?.cleanup();
    process.env = before;
  });

  async function setup() {
    const slug = 'check-' + randomBytes(6).toString('hex');
    const user = await app.get<UserRepository>(USER_REPOSITORY).create({
      email: slug + '@example.com',
      fullName: 'Owner',
      role: 'admin',
      status: 'active',
      passwordHash: null,
      emailVerifiedAt: new Date(),
    });
    const ws = app.get(WorkspacesService);
    const {
      workspace: { id },
    } = await ws.createWorkspaceWithOwner({ name: slug, slug, ownerUserId: user.id });
    const entitlements = app.get(EntitlementService);
    await entitlements.ensureFreeSubscriptionForWorkspace(id);
    const catalog = app.get<BillingCatalogRepository>(BILLING_CATALOG_REPOSITORY);
    const subscription = await catalog.findSubscriptionByWorkspaceId(id);
    const setLimit = async (limit: number, features: Record<string, boolean> = {}) => {
      await catalog.updateSubscription(subscription!.id, {
        entitlementOverrides: { tickets_per_month: limit, seats: 5, ...features },
      });
      await db.connection
        .collection('usage_buckets')
        .deleteMany({ workspace_id: new Types.ObjectId(id), bucket_key: 'tickets' });
      entitlements.invalidateCache(id);
    };
    await setLimit(10);
    const issued = await app.get(AuthService).issueSessionForUser(user, {}, id);
    const auth = 'Bearer ' + issued.accessToken;
    const createChannel = (type: 'email' | 'web_chat') =>
      TenantContext.run({ workspaceId: id, source: 'http' }, () =>
        app.get(ChannelsService).createChannel(
          { id: user.id, role: 'admin', sid: 'test', permissions: [], teamMemberships: [] },
          createChannelRequestSchema.parse({
            type,
            name: type,
            allowed_origins: ['https://shop.example.com'],
            config:
              type === 'email'
                ? {
                    outbound_from: 'agent@example.com',
                    inbound_address: 'support@example.com',
                    webhook_secret: secret,
                  }
                : {},
          }),
          { ip: null, requestId: null, userAgent: null },
        ),
      );
    const chat = await createChannel('web_chat');
    const email = await createChannel('email');
    const session = () =>
      request(server())
        .post('/api/v1/widget/sessions')
        .set('Origin', 'https://shop.example.com')
        .send({ channel_token: chat.publicToken, visitor_id: randomUUID() });
    const started = await session().expect(200);
    const { session_token, contact } = (started.body as { data: WidgetSessionResponse }).data;
    const payload = {
      message_id: '<' + slug + '@example.com>',
      from_email: 'buyer@example.com',
      to_email: 'support@example.com',
      subject: 'Sensitive request',
      text: 'private content',
    };
    const mail = (signature = signEmailWebhookPayload(secret, JSON.stringify(payload))) =>
      request(server())
        .post('/api/v1/channels/email/inbound/' + email.publicToken)
        .set('X-KConnect-Email-Signature', signature)
        .send(payload);
    const status = async (next: WorkspaceStatus) => {
      await workspaces.updateWorkspace(id, { status: next });
      entitlements.invalidateCache(id);
    };
    const scope = { workspace_id: new Types.ObjectId(id) };
    return {
      id,
      auth,
      status,
      setLimit,
      session,
      sessionToken: session_token,
      channelToken: chat.publicToken,
      mail,
      queued: () => db.connection.collection('inbound_email_queue').find(scope).toArray(),
      count: () => db.connection.collection('tickets').countDocuments(scope),
      widget: () =>
        request(server())
          .post('/api/v1/widget/tickets/current/messages')
          .set('X-Widget-Session', session_token)
          .send({ content: 'Start chat', client_message_id: randomUUID() }),
      offline: () =>
        request(server())
          .post('/api/v1/widget/offline-messages')
          .set('X-Widget-Session', session_token)
          .send({ name: 'Visitor', email: 'visitor@example.com', message: 'Help me please' }),
      create: () =>
        request(server()).post('/api/v1/tickets').set('Authorization', auth).send({
          contact_id: contact.id,
          channel_id: chat.id,
          subject: 'Question',
          message: 'How?',
        }),
      exportData: () =>
        request(server())
          .post('/api/v1/contacts/' + contact.id + '/export')
          .set('Authorization', auth),
    };
  }

  it('isolates shared shortcuts, their uniqueness and writes across workspaces', async () => {
    const a = await setup();
    const b = await setup();
    const base = '/api/v1/canned-responses';
    const create = (auth: string, title: string) =>
      request(server()).post(base).set('Authorization', auth).send({
        scope: 'global',
        title,
        shortcut: 'welcome',
        content: 'Welcome!',
      });
    const created = await create(a.auth, 'First workspace').expect(201);
    const path = base + '/' + (created.body as { data: { id: string } }).data.id;
    const list = await request(server()).get(base).set('Authorization', b.auth).expect(200);
    expect(list.body).toMatchObject({ data: [] });
    await request(server()).get(path).set('Authorization', b.auth).expect(404);
    await request(server())
      .patch(path)
      .set('Authorization', b.auth)
      .send({ title: 'Changed' })
      .expect(404);
    await request(server()).delete(path).set('Authorization', b.auth).expect(404);
    const own = await request(server()).get(path).set('Authorization', a.auth).expect(200);
    expect(own.body).toMatchObject({ data: { title: 'First workspace' } });
    await create(b.auth, 'Second workspace').expect(201);
    await create(b.auth, 'Duplicate').expect(409);
  });

  it('binds API tokens to the issuing workspace, live permissions and plan', async () => {
    const a = await setup();
    const b = await setup();
    await a.setLimit(10, { api_access: true });
    await b.setLimit(10, { api_access: true });
    const path = '/api/v1/integrations/api-tokens';
    const created = await request(server())
      .post(path)
      .set('Authorization', a.auth)
      .send({ name: 'Workspace reader', scopes: ['tickets:read'] })
      .expect(201);
    const { id, plain_token } = (created.body as { data: { id: string; plain_token: string } })
      .data;
    const otherList = await request(server()).get(path).set('Authorization', b.auth).expect(200);
    expect(otherList.body).toMatchObject({ data: [] });
    await request(server())
      .delete(path + '/' + id)
      .set('Authorization', b.auth)
      .expect(404);
    const ticket = async (ws: typeof a) => {
      const result = await ws.create().expect(201);
      return (result.body as { data: { id: string } }).data.id;
    };
    const own = await ticket(a);
    const other = await ticket(b);
    const read = (ticketId: string) =>
      request(server())
        .get('/api/v1/tickets/' + ticketId)
        .set('Authorization', 'Bearer ' + plain_token);
    await read(own).expect(200);
    await read(other).expect(404);
    await request(server())
      .get('/api/v1/contacts')
      .set('Authorization', 'Bearer ' + plain_token)
      .expect(403);
    await a.setLimit(10, { api_access: false });
    await read(own).expect(402);
    await a.setLimit(10, { api_access: true });
    await request(server())
      .delete(path + '/' + id)
      .set('Authorization', a.auth)
      .expect(200);
    await read(own).expect(401);
  });

  it('attributes widget and signed email survey responses to the ticket workspace', async () => {
    const b = await setup();
    for (const source of ['email', 'widget']) {
      const a = await setup();
      await a.setLimit(10, { csat: true });
      const message = await a.widget().expect(201);
      const id = (message.body as { data: { ticket: { id: string } } }).data.ticket.id;
      const base = '/api/v1/tickets/' + id;
      const agent = (path: string) =>
        request(server())
          .post(base + path)
          .set('Authorization', a.auth);
      await agent('/claim').expect(200);
      await agent('/status').send({ status: 'resolved' }).expect(200);
      const rate = (session: string) =>
        request(server())
          .post('/api/v1/widget/csat')
          .set('X-Widget-Session', session)
          .send({ ticket_id: id, rating: 5 });
      await rate(b.sessionToken).expect(404);
      if (source === 'widget') {
        await rate(a.sessionToken).expect(201);
      } else {
        const survey = await agent('/csat-request').expect(200);
        const url = new URL((survey.body as { data: { survey_url: string } }).data.survey_url);
        const token = url.searchParams.get('token');
        await request(server()).post('/api/v1/csat/submit').send({ token, rating: 4 }).expect(201);
      }
      const record = await db.connection
        .collection('csat_responses')
        .findOne({ ticket_id: new Types.ObjectId(id) });
      expect(String(record?.workspace_id)).toBe(a.id);
    }
  });

  it('isolates published articles, votes and widget suggestions when workspaces share slugs', async () => {
    const create = async (label: string) => {
      const ws = await setup();
      await ws.setLimit(10, { knowledge_base: true });
      const response = await request(server())
        .post('/api/v1/kb/articles')
        .set('Authorization', ws.auth)
        .send({
          title: 'Shipping ' + label,
          slug: 'shipping',
          body_markdown: 'Please contact us',
          status: 'published',
        })
        .expect(201);
      const article = (response.body as { data: { id: string; slug: string; public_url: string } })
        .data;
      expect(article.slug).toBe('shipping');
      expect(new URL(article.public_url).searchParams.get('channel_token')).toBe(ws.channelToken);
      return { ws, article };
    };
    const a = await create('Alpha');
    const b = await create('Beta');
    const base = '/api/v1/kb/public';
    const path = base + '/articles/shipping';
    const first = { channel_token: a.ws.channelToken };
    await request(server())
      .get('/api/v1/kb/articles/' + b.article.id)
      .set('Authorization', a.ws.auth)
      .expect(404);
    await request(server()).get(path).query({ channel_token: 'unavailable' }).expect(404);
    const read = await request(server()).get(path).query(first).expect(200);
    expect(read.body).toMatchObject({ data: { id: a.article.id } });
    await request(server())
      .post(path + '/helpful')
      .query(first)
      .send({ helpful: true })
      .expect(201);
    const second = await request(server())
      .get(path)
      .query({ channel_token: b.ws.channelToken })
      .expect(200);
    expect(second.body).toMatchObject({ data: { id: b.article.id, helpful_yes: 0 } });
    const suggestions = await request(server())
      .get(base + '/suggest')
      .query({ ...first, q: 'shipping' })
      .set('Origin', 'https://shop.example.com')
      .expect('Access-Control-Allow-Origin', 'https://shop.example.com')
      .expect(200);
    expect(suggestions.body).toMatchObject({
      data: [{ id: a.article.id, url: a.article.public_url }],
    });
    await a.ws.status('suspended');
    await request(server()).get(path).query(first).expect(403);
  });

  it.each(['active', 'trialing', 'past_due', 'suspended'] as const)(
    'enforces %s across all six capabilities',
    async (status) => {
      const ws = await setup();
      await ws.status(status);
      const suspended = status === 'suspended';
      await request(server()).get('/api/v1/tickets').set('Authorization', ws.auth).expect(200);
      await request(server())
        .get('/api/v1/billing/usage')
        .set('Authorization', ws.auth)
        .expect(200);
      await ws.exportData().expect(200);
      await request(server())
        .post('/api/v1/workspaces/current/invitations')
        .set('Authorization', ws.auth)
        .send({ email: 'new@example.com', role: 'agent' })
        .expect(suspended ? 403 : status === 'past_due' ? 402 : 201);
      await ws.create().expect(suspended ? 403 : 201);
      await ws
        .session()
        .expect('Access-Control-Allow-Origin', 'https://shop.example.com')
        .expect(suspended ? 403 : 200);
      await ws.widget().expect(suspended ? 403 : 201);
      await ws.offline().expect(suspended ? 403 : 201);
      await ws.mail('invalid').expect(403);
      expect(await ws.queued()).toHaveLength(0);
      const inbound = await ws.mail().expect(200);
      expect(inbound.body).toMatchObject({
        data: { status: suspended ? 'queued' : 'ticket_created' },
      });
      if (suspended) {
        expect(await ws.count()).toBe(0);
        await ws.mail().expect(200);
        const queued = await ws.queued();
        expect(queued).toHaveLength(1);
        expect(JSON.stringify(queued)).not.toContain('private content');
        await app.get(InboundEmailRetryJob).runOnce();
        expect(await ws.count()).toBe(0);
        await ws.status('active');
        await app.get(InboundEmailRetryJob).runOnce();
        expect(await ws.count()).toBe(1);
        expect(await ws.queued()).toHaveLength(0);
        expect((await ws.mail().expect(200)).body).toMatchObject({ data: { status: 'duplicate' } });
      }
    },
  );

  it('prevents new tickets at quota, parks inbound email and resumes only once after a grant', async () => {
    const ws = await setup();
    await ws.setLimit(0);
    await ws.create().expect(402);
    expect((await ws.session().expect(200)).body).toMatchObject({
      data: { channel: { is_online: false, offline_reason: 'quota_exceeded' } },
    });
    await ws.widget().expect(402);
    await ws.offline().expect(402);
    expect((await ws.mail().expect(200)).body).toMatchObject({ data: { status: 'queued' } });
    await app.get(InboundEmailRetryJob).runOnce();
    expect(await ws.count()).toBe(0);
    expect(await ws.queued()).toHaveLength(1);
    await ws.setLimit(2);
    await Promise.all([
      app.get(InboundEmailRetryJob).runOnce(),
      app.get(InboundEmailRetryJob).runOnce(),
    ]);
    expect(await ws.count()).toBe(1);
    expect(await ws.queued()).toHaveLength(0);
  });

  it('allows follow-up messages on an existing ticket after the last unit is consumed', async () => {
    const ws = await setup();
    await ws.setLimit(1);
    await ws.widget().expect(201);
    await ws.create().expect(402);
    await ws.widget().expect(201);
    expect(await ws.count()).toBe(1);
  });

  it('expires parked email after seven days even before the MongoDB TTL monitor runs', async () => {
    const ws = await setup();
    await ws.status('suspended');
    await ws.mail().expect(200);
    await ws.status('active');
    await app.get(InboundEmailRetryJob).runOnce(new Date(Date.now() + 7 * 86400000 + 1000));
    expect(await ws.count()).toBe(0);
    expect(await ws.queued()).toHaveLength(0);
  });
});
