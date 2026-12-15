import { randomBytes } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { ChannelResponse, TicketResponse } from '@kconnect/shared';
import request from 'supertest';
import type { App } from 'supertest/types';
import { AppModule } from '../../app.module';
import { configureApplication } from '../../bootstrap.util';
import {
  startTestMongoReplSet,
  type TestMongoContext,
} from '../../../test/helpers/mongo-replset.util';
import { PasswordHasherService } from '../../modules/auth';
import { USER_REPOSITORY, type UserRepository } from '../../modules/users';
import { LocalDiskStorageAdapter } from '../../infrastructure/storage/local-disk-storage.adapter';

const TEST_ENC_KEY = Buffer.alloc(32, 0x6e).toString('base64');

interface ApiSuccess<T> {
  success: true;
  data: T;
}

describe('S5.4 / T5.4.1-T5.4.2 OWASP ASVS L2 Negative Security & Hardening Suite', () => {
  jest.setTimeout(60_000);

  let mongoCtx: TestMongoContext;
  let app: INestApplication;
  let adminToken: string;
  let agentAToken: string;
  let agentBToken: string;
  let agentAId: string;
  let metricsToken: string;

  const server = (): App => app.getHttpServer() as App;

  beforeAll(async () => {
    mongoCtx = await startTestMongoReplSet();
    metricsToken = randomBytes(24).toString('hex');

    process.env.NODE_ENV = 'test';
    process.env.MONGODB_URI = mongoCtx.uri;
    process.env.MONGODB_DB_NAME = mongoCtx.dbName;
    process.env.DASHBOARD_URL = 'https://app.kconnect.test';
    process.env.JWT_ACCESS_SECRET = randomBytes(32).toString('hex');
    process.env.APP_ENCRYPTION_KEY = TEST_ENC_KEY;
    process.env.METRICS_BEARER_TOKEN = metricsToken;
    process.env.ENABLE_SCHEDULED_JOBS = 'false';
    process.env.LOG_LEVEL = 'silent';

    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleRef.createNestApplication({ bodyParser: false });
    configureApplication(app);
    await app.init();

    const userRepo = app.get<UserRepository>(USER_REPOSITORY);
    const hasher = app.get(PasswordHasherService);
    const passwordHash = await hasher.hash('StrongPass123!');

    await userRepo.create({
      email: 'sec-admin@kconnect.test',
      passwordHash,
      fullName: 'Sec Admin',
      role: 'admin',
      status: 'active',
    });
    const agentA = await userRepo.create({
      email: 'sec-agent-a@kconnect.test',
      passwordHash,
      fullName: 'Sec Agent A',
      role: 'agent',
      status: 'active',
    });
    agentAId = agentA.id;
    await userRepo.create({
      email: 'sec-agent-b@kconnect.test',
      passwordHash,
      fullName: 'Sec Agent B',
      role: 'agent',
      status: 'active',
    });

    const login = async (email: string) => {
      const res = await request(server())
        .post('/api/v1/auth/login')
        .send({ email, password: 'StrongPass123!' })
        .expect(200);
      return (res.body as ApiSuccess<{ access_token: string }>).data.access_token;
    };

    adminToken = await login('sec-admin@kconnect.test');
    agentAToken = await login('sec-agent-a@kconnect.test');
    agentBToken = await login('sec-agent-b@kconnect.test');
  });

  afterAll(async () => {
    if (app) await app.close();
    if (mongoCtx) await mongoCtx.cleanup();
  });

  it('T5.4.1 enforces Helmet security headers, Permissions-Policy, strict CORS, and protected /metrics', async () => {
    const allowedRes = await request(server())
      .get('/api/v1/health')
      .set('Origin', 'https://app.kconnect.test')
      .expect(200);

    expect(allowedRes.headers['x-powered-by']).toBeUndefined();
    expect(allowedRes.headers['x-content-type-options']).toBe('nosniff');
    expect(allowedRes.headers['x-frame-options']).toBe('DENY');
    expect(allowedRes.headers['referrer-policy']).toBe('strict-origin-when-cross-origin');
    expect(allowedRes.headers['strict-transport-security']).toContain('max-age=31536000');
    expect(allowedRes.headers['permissions-policy']).toBe(
      'camera=(), microphone=(), geolocation=()',
    );
    expect(allowedRes.headers['access-control-allow-origin']).toBe('https://app.kconnect.test');

    // Disallowed origin receives no ACAO header
    const evilRes = await request(server())
      .get('/api/v1/health')
      .set('Origin', 'https://evil.attacker.test')
      .expect(200);
    expect(evilRes.headers['access-control-allow-origin']).toBeUndefined();

    // Metrics endpoint rejects anonymous access, allows scrape bearer token
    await request(server()).get('/api/v1/metrics').expect(401);
    const metricsRes = await request(server())
      .get('/api/v1/metrics')
      .set('Authorization', `Bearer ${metricsToken}`)
      .expect(200);
    expect(metricsRes.text).toContain('kconnect_http_requests_total');
  });

  it('T5.4.2 blocks NoSQL operator injection, mass assignment, prototype pollution, and oversized payloads', async () => {
    // NoSQL operator injection in login body
    await request(server())
      .post('/api/v1/auth/login')
      .send({ email: { $ne: null }, password: { $ne: null } })
      .expect(400);

    // Mass assignment on user/team creation rejected by strict Zod
    await request(server())
      .post('/api/v1/teams')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ name: 'Team X', is_admin_override: true })
      .expect(400);

    // Prototype pollution payload must not pollute Object.prototype
    const rawProtoPayload =
      '{"name":"Test Team","__proto__":{"polluted":true},"constructor":{"prototype":{"polluted":true}}}';
    await request(server())
      .post('/api/v1/teams')
      .set('Authorization', `Bearer ${adminToken}`)
      .set('Content-Type', 'application/json')
      .send(rawProtoPayload)
      .expect(400);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();

    // Oversized JSON body > 1 MB rejected with 413
    const huge = 'x'.repeat(1_200_000);
    await request(server())
      .post('/api/v1/teams')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ name: huge })
      .expect(413);
  });

  it('T5.4.2 enforces IDOR 404 isolation, blocks SSRF, ReDoS regexes, and path traversal', async () => {
    // Create Team A with Agent A only, plus a ticket in Team A
    const teamARes = await request(server())
      .post('/api/v1/teams')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ name: 'Secret Team A', assignment_strategy: 'manual' })
      .expect(201);
    const teamAId = (teamARes.body as ApiSuccess<{ id: string }>).data.id;

    await request(server())
      .post(`/api/v1/teams/${teamAId}/members`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ user_id: agentAId, role: 'member' })
      .expect(201);

    const chRes = await request(server())
      .post('/api/v1/channels')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        name: 'Sec Widget',
        type: 'web_chat',
        allowed_origins: ['https://shop.example.com'],
        default_team_id: teamAId,
      })
      .expect(201);
    const channel = (chRes.body as ApiSuccess<ChannelResponse>).data;

    const contactRes = await request(server())
      .post('/api/v1/contacts')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ name: 'Private Customer', email: 'private@customer.test' })
      .expect(201);
    const contactId = (contactRes.body as ApiSuccess<{ id: string }>).data.id;

    const ticketRes = await request(server())
      .post('/api/v1/tickets')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        subject: 'Confidential issue',
        contact_id: contactId,
        channel_id: channel.id,
        team_id: teamAId,
        message: 'Sensitive data',
      })
      .expect(201);
    const ticket = (ticketRes.body as ApiSuccess<TicketResponse>).data;

    // Agent A sees ticket; Agent B (not in Team A) gets 404 IDOR defence (NOT 403 / 200)
    await request(server())
      .get(`/api/v1/tickets/${ticket.id}`)
      .set('Authorization', `Bearer ${agentAToken}`)
      .expect(200);

    await request(server())
      .get(`/api/v1/tickets/${ticket.id}`)
      .set('Authorization', `Bearer ${agentBToken}`)
      .expect(404);

    // Malformed ObjectId -> 400
    await request(server())
      .get('/api/v1/tickets/not-a-valid-objectid')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(400);

    // SSRF blocked on webhook creation
    await request(server())
      .post('/api/v1/integrations/webhooks')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        name: 'SSRF Metadata',
        url: 'https://169.254.169.254/latest/meta-data',
        events: ['ticket.created'],
      })
      .expect(422);

    // ReDoS catastrophic regex blocked on routing rule creation
    const redosRes = await request(server())
      .post('/api/v1/routing-rules')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        name: 'ReDoS Rule',
        priority_order: 1,
        conditions: {
          logic: 'all',
          clauses: [{ field: 'subject', operator: 'matches_regex', value: '(a+)+$' }],
        },
        target: { team_id: teamAId },
      });
    expect([400, 422]).toContain(redosRes.status);

    // Path traversal blocked by storage adapter
    const localStorage = app.get(LocalDiskStorageAdapter);
    expect(() => localStorage.resolveSafePath('../../etc/passwd')).toThrow();
    expect(() => localStorage.resolveSafePath('2026/12/file\0.png')).toThrow();
  });
});
