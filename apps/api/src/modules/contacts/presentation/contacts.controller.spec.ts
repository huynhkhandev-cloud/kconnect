import { randomBytes } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { getConnectionToken } from '@nestjs/mongoose';
import { Test } from '@nestjs/testing';
import type {
  AuthTokensResponse,
  ContactDetailResponse,
  ContactRecentTicketSummary,
  ContactResponse,
} from '@kconnect/shared';
import type { Connection } from 'mongoose';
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
import { ContactsService } from '../application/contacts.service';
import { CONTACT_REPOSITORY, type ContactRepository } from '../domain/contact.repository';
import {
  CONTACT_TICKETS_LOOKUP,
  type ContactTicketsLookupPort,
} from '../domain/contact-tickets.port';

interface ApiSuccess<T, M = { request_id: string }> {
  success: true;
  data: T;
  error: null;
  meta: M;
}

describe('FR-CON-001..006 & T1.2.1..T1.2.4 Contacts repository, context privacy & REST API suite', () => {
  jest.setTimeout(60_000);

  let mongo: TestMongoContext;
  let app: INestApplication<App>;
  let restoreEnv: () => void;
  let connection: Connection;
  let contactRepo: ContactRepository;
  let contactsService: ContactsService;
  let agentToken: string;

  const mockRecentTicket: ContactRecentTicketSummary = {
    id: '6571a0ee0000000000000999',
    code: 'KC-000042',
    subject: 'Order tracking question',
    status: 'open',
    priority: 'normal',
    created_at: '2026-12-14T08:00:00.000Z',
    last_message_at: '2026-12-14T08:10:00.000Z',
  };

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

    for (const [key, val] of Object.entries(nextEnv)) {
      prevEnv[key] = process.env[key];
      process.env[key] = val;
    }
    restoreEnv = () => {
      for (const [key, val] of Object.entries(prevEnv)) {
        if (val === undefined) delete process.env[key];
        else process.env[key] = val;
      }
    };

    const noopMail: MailPort = { send: () => Promise.resolve() };
    const stubLookup: ContactTicketsLookupPort = {
      findRecentTicketsForContact: () => Promise.resolve([mockRecentTicket]),
      listTicketsForContact: () =>
        Promise.resolve({
          items: [mockRecentTicket],
          nextCursor: null,
          hasMore: false,
        }),
    };

    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(MAIL_PORT)
      .useValue(noopMail)
      .overrideProvider(CONTACT_TICKETS_LOOKUP)
      .useValue(stubLookup)
      .compile();

    app = moduleRef.createNestApplication();
    configureApplication(app);
    await app.init();

    connection = moduleRef.get<Connection>(getConnectionToken());
    contactRepo = moduleRef.get<ContactRepository>(CONTACT_REPOSITORY);
    contactsService = moduleRef.get<ContactsService>(ContactsService);

    const userRepo = moduleRef.get<UserRepository>(USER_REPOSITORY);
    const hasher = moduleRef.get<PasswordHasherService>(PasswordHasherService);
    const passwordHash = await hasher.hash('StrongPass123!');
    await userRepo.create({
      email: 'agent@contacts.test',
      fullName: 'Support Agent',
      passwordHash,
      role: 'agent',
      status: 'active',
    });

    const loginRes = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ email: 'agent@contacts.test', password: 'StrongPass123!' })
      .expect(200);
    agentToken = (loginRes.body as ApiSuccess<AuthTokensResponse>).data.access_token;
  });

  afterAll(async () => {
    await app?.close();
    await mongo?.cleanup();
    restoreEnv?.();
  });

  it('persists hashed IP only and supports repository lookups by visitor_id, external_id, and email', async () => {
    const rawIp = '113.161.88.77';
    const visitor = await contactsService.resolveVisitorSession({
      visitorId: 'vis-repo-test-1',
      context: {
        page_url: 'https://shop.example.com/pricing',
        referrer: 'https://google.com',
        user_agent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0)',
      },
      rawIp,
      identity: {
        external_id: 'ext_repo_1',
        name: 'Hoa Nguyen',
        email: 'HOA@Example.com',
        attributes: { opaque_plan_code: 'PRO-99' },
      },
    });

    const byVisitor = await contactRepo.findByVisitorId('vis-repo-test-1');
    const byExternal = await contactRepo.findByExternalId('ext_repo_1');
    const byEmail = await contactRepo.findByEmail('hoa@example.com');

    expect(byVisitor?.id).toBe(visitor.id);
    expect(byExternal?.id).toBe(visitor.id);
    expect(byEmail?.id).toBe(visitor.id);
    expect(byExternal?.customFields).toEqual({ opaque_plan_code: 'PRO-99' });

    // Confirm raw MongoDB document NEVER persists raw IP
    const rawDoc = await connection.collection('contacts').findOne({ external_id: 'ext_repo_1' });
    expect(rawDoc).toBeTruthy();
    expect(JSON.stringify(rawDoc)).not.toContain(rawIp);
    expect((rawDoc?.last_context as { ip_hash?: string })?.ip_hash).toMatch(/^[a-f0-9]{32}$/);
    expect((rawDoc?.last_context as { country?: string })?.country).toBe('VN');
  });

  it('serves CRUD, search pagination envelope, detail with recent_tickets, patch and cursor ticket history', async () => {
    const createRes = await request(app.getHttpServer())
      .post('/api/v1/contacts')
      .set('Authorization', `Bearer ${agentToken}`)
      .send({
        external_id: 'ext_rest_100',
        name: 'Khang Le',
        email: 'khang.le@example.com',
        phone: '+84909111222',
        custom_fields: { company_size: 45 },
        notes: 'Initial note',
      })
      .expect(201);

    const created = (createRes.body as ApiSuccess<ContactResponse>).data;
    expect(created.email).toBe('khang.le@example.com');
    expect(created.custom_fields).toEqual({ company_size: 45 });

    // Duplicate external_id -> 409 duplicate_resource
    await request(app.getHttpServer())
      .post('/api/v1/contacts')
      .set('Authorization', `Bearer ${agentToken}`)
      .send({ external_id: 'ext_rest_100', name: 'Duplicate' })
      .expect(409);

    // List with search query + page envelope
    const listRes = await request(app.getHttpServer())
      .get('/api/v1/contacts?q=khang&page=1&limit=10')
      .set('Authorization', `Bearer ${agentToken}`)
      .expect(200);
    const listBody = listRes.body as ApiSuccess<
      ContactResponse[],
      { request_id: string; page: number; limit: number; total: number }
    >;
    expect(listBody.data.map((c) => c.id)).toContain(created.id);
    expect(listBody.meta.page).toBe(1);
    expect(listBody.meta.limit).toBe(10);
    expect(listBody.meta.total).toBeGreaterThanOrEqual(1);

    // Unknown query parameter rejected 400
    await request(app.getHttpServer())
      .get('/api/v1/contacts?unknown_param=1')
      .set('Authorization', `Bearer ${agentToken}`)
      .expect(400);

    // Get detail includes recent_tickets summary
    const detailRes = await request(app.getHttpServer())
      .get(`/api/v1/contacts/${created.id}`)
      .set('Authorization', `Bearer ${agentToken}`)
      .expect(200);
    const detail = (detailRes.body as ApiSuccess<ContactDetailResponse>).data;
    expect(detail.recent_tickets).toEqual([mockRecentTicket]);

    // Patch contact profile + custom_fields merge + block
    const patchRes = await request(app.getHttpServer())
      .patch(`/api/v1/contacts/${created.id}`)
      .set('Authorization', `Bearer ${agentToken}`)
      .send({
        name: 'Khang Le Updated',
        notes: 'Updated notes',
        custom_fields: { tier: 'gold' },
        is_blocked: true,
      })
      .expect(200);
    const patched = (patchRes.body as ApiSuccess<ContactResponse>).data;
    expect(patched.name).toBe('Khang Le Updated');
    expect(patched.is_blocked).toBe(true);
    expect(patched.custom_fields).toEqual({ company_size: 45, tier: 'gold' });

    // Cursor-paginated tickets endpoint
    const ticketsRes = await request(app.getHttpServer())
      .get(`/api/v1/contacts/${created.id}/tickets?limit=10`)
      .set('Authorization', `Bearer ${agentToken}`)
      .expect(200);
    const ticketsBody = ticketsRes.body as ApiSuccess<
      ContactRecentTicketSummary[],
      { request_id: string; limit: number; next_cursor: string | null; has_more: boolean }
    >;
    expect(ticketsBody.data).toEqual([mockRecentTicket]);
    expect(ticketsBody.meta.limit).toBe(10);
    expect(ticketsBody.meta.has_more).toBe(false);
    expect(ticketsBody.meta.next_cursor).toBeNull();
  });
});
