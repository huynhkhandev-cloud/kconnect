import { randomBytes } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { getModelToken } from '@nestjs/mongoose';
import type { Model } from 'mongoose';
import { TicketDocument } from '../infrastructure/schemas/ticket.schema';
import { Test } from '@nestjs/testing';
import type {
  AuthTokensResponse,
  ChannelResponse,
  ContactDetailResponse,
  ContactResponse,
  TeamResponse,
  TicketActivityResponse,
  TicketCountsResponse,
  TicketResponse,
} from '@kconnect/shared';
import request from 'supertest';
import type { App } from 'supertest/types';
import { AppModule } from '../../../app.module';
import { configureApplication } from '../../../bootstrap.util';
import type { AuthenticatedUser } from '../../../common/auth/auth-user.types';
import {
  DOMAIN_EVENTS,
  type TicketCreatedEvent,
  type TicketPriorityChangedEvent,
  type TicketStatusChangedEvent,
} from '../../../common/events/domain-events.constants';
import { MAIL_PORT, type MailPort } from '../../../common/mail/mail.port';
import {
  startTestMongoReplSet,
  type TestMongoContext,
} from '../../../../test/helpers/mongo-replset.util';
import { PasswordHasherService } from '../../auth';
import { USER_REPOSITORY, type UserRepository } from '../../users';
import { TICKET_REPOSITORY, type TicketRepository } from '../domain/ticket.repository';

interface ApiSuccess<T, M = { request_id: string }> {
  success: true;
  data: T;
  error: null;
  meta: M;
}

interface ApiFailure {
  success: false;
  data: null;
  error: { code: string; message: string };
}

function planContainsStage(planNode: unknown, stageName: string): boolean {
  if (!planNode || typeof planNode !== 'object') {
    return false;
  }
  const obj = planNode as Record<string, unknown>;
  if (obj.stage === stageName) {
    return true;
  }
  return Object.values(obj).some((val) => {
    if (Array.isArray(val)) {
      return val.some((item) => planContainsStage(item, stageName));
    }
    return planContainsStage(val, stageName);
  });
}

describe('FR-TKT-001..012 & T1.3.2..T1.3.6 Tickets core, counter, cursor listing, explain, concurrency & activities suite', () => {
  jest.setTimeout(60_000);

  let mongo: TestMongoContext;
  let app: INestApplication<App>;
  let restoreEnv: () => void;
  let ticketRepo: TicketRepository;
  let eventEmitter: EventEmitter2;

  let adminToken: string;
  let agentAToken: string;
  let agentBToken: string;
  let adminId: string;
  let agentAId: string;
  let teamAId: string;
  let teamBId: string;
  let channelId: string;
  let contactId: string;

  let ipSeq = 1;
  const nextIp = (): string => `10.40.0.${ipSeq++}`;

  async function loginAs(email: string, password: string): Promise<AuthTokensResponse> {
    const res = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .set('X-Forwarded-For', nextIp())
      .send({ email, password })
      .expect(200);
    return (res.body as ApiSuccess<AuthTokensResponse>).data;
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

    // Wait for the indexes used by explain() before issuing the first inbox query.
    await moduleRef.get<Model<TicketDocument>>(getModelToken(TicketDocument.name)).init();
    ticketRepo = moduleRef.get<TicketRepository>(TICKET_REPOSITORY);
    eventEmitter = moduleRef.get<EventEmitter2>(EventEmitter2);
    const userRepo = moduleRef.get<UserRepository>(USER_REPOSITORY);
    const hasher = moduleRef.get<PasswordHasherService>(PasswordHasherService);
    const pw = await hasher.hash('StrongPass123!');

    const admin = await userRepo.create({
      email: 'admin@tickets.test',
      fullName: 'Ticket Admin',
      passwordHash: pw,
      role: 'admin',
      status: 'active',
    });
    const agentA = await userRepo.create({
      email: 'agenta@tickets.test',
      fullName: 'Agent Alpha',
      passwordHash: pw,
      role: 'agent',
      status: 'active',
    });
    const agentB = await userRepo.create({
      email: 'agentb@tickets.test',
      fullName: 'Agent Beta',
      passwordHash: pw,
      role: 'agent',
      status: 'active',
    });
    adminId = admin.id;
    agentAId = agentA.id;

    adminToken = (await loginAs('admin@tickets.test', 'StrongPass123!')).access_token;
    agentAToken = (await loginAs('agenta@tickets.test', 'StrongPass123!')).access_token;
    agentBToken = (await loginAs('agentb@tickets.test', 'StrongPass123!')).access_token;

    // Create Team A (with Agent A) & Team B (with Agent B)
    const teamARes = await request(app.getHttpServer())
      .post('/api/v1/teams')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ name: 'Support Alpha' })
      .expect(201);
    teamAId = (teamARes.body as ApiSuccess<TeamResponse>).data.id;

    const teamBRes = await request(app.getHttpServer())
      .post('/api/v1/teams')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ name: 'Billing Beta' })
      .expect(201);
    teamBId = (teamBRes.body as ApiSuccess<TeamResponse>).data.id;

    await request(app.getHttpServer())
      .post(`/api/v1/teams/${teamAId}/members`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ user_id: agentA.id, role: 'member' })
      .expect(201);

    await request(app.getHttpServer())
      .post(`/api/v1/teams/${teamBId}/members`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ user_id: agentB.id, role: 'member' })
      .expect(201);

    // Create Channel & Contact
    const chRes = await request(app.getHttpServer())
      .post('/api/v1/channels')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        name: 'Primary Web Chat',
        allowed_origins: ['https://shop.example.com'],
        default_team_id: teamAId,
      })
      .expect(201);
    channelId = (chRes.body as ApiSuccess<ChannelResponse>).data.id;

    const contactRes = await request(app.getHttpServer())
      .post('/api/v1/contacts')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        external_id: 'cust_ticket_1',
        name: 'Minh Khanh',
        email: 'minh.khanh@example.com',
      })
      .expect(201);
    contactId = (contactRes.body as ApiSuccess<ContactResponse>).data.id;
  });

  afterAll(async () => {
    await app?.close();
    await mongo?.cleanup();
    restoreEnv?.();
  });

  it('generates unique monotonic KC-xxxxxx codes under parallel creation and deduplicates client_message_id', async () => {
    const createdEvents: TicketCreatedEvent[] = [];
    eventEmitter.on(DOMAIN_EVENTS.TICKET_CREATED, (evt: TicketCreatedEvent) =>
      createdEvents.push(evt),
    );

    const parallelResponses = await Promise.all(
      Array.from({ length: 12 }, (_, idx) =>
        request(app.getHttpServer())
          .post('/api/v1/tickets')
          .set('Authorization', `Bearer ${adminToken}`)
          .send({
            contact_id: contactId,
            channel_id: channelId,
            subject: `Parallel ticket #${idx + 1}`,
            message: `Customer inquiry #${idx + 1}`,
            team_id: idx % 2 === 0 ? teamAId : teamBId,
            assignee_id: idx === 0 ? agentAId : null,
            priority: idx % 3 === 0 ? 'high' : 'normal',
            client_message_id: `init-msg-parallel-${idx + 1}`,
          })
          .expect(201),
      ),
    );

    const tickets = parallelResponses.map((r) => (r.body as ApiSuccess<TicketResponse>).data);
    const codes = tickets.map((t) => t.code);
    expect(new Set(codes).size).toBe(12);
    for (const code of codes) {
      expect(code).toMatch(/^KC-\d{6}$/);
    }
    expect(createdEvents.length).toBeGreaterThanOrEqual(12);

    // Idempotent repeat with same client_message_id returns existing ticket without creating a new code
    const repeatRes = await request(app.getHttpServer())
      .post('/api/v1/tickets')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        contact_id: contactId,
        channel_id: channelId,
        subject: 'Parallel ticket #1',
        message: 'Customer inquiry #1',
        team_id: teamAId,
        client_message_id: 'init-msg-parallel-1',
      })
      .expect(201);
    expect((repeatRes.body as ApiSuccess<TicketResponse>).data.id).toBe(tickets[0]!.id);
  });

  it('uses MongoDB indexes (no COLLSCAN) for inbox queries and supports visibility-scoped cursor pagination and counts', async () => {
    // 1. Verify explain plan for inbox queries has ZERO COLLSCAN
    const adminActor: AuthenticatedUser = {
      id: adminId,
      role: 'admin',
      sid: 'sid',
      permissions: [],
      teamMemberships: [],
    };
    const agentActor: AuthenticatedUser = {
      id: agentAId,
      role: 'agent',
      sid: 'sid',
      permissions: [],
      teamMemberships: [{ teamId: teamAId, role: 'member' }],
    };

    const allPlan = await ticketRepo.explainInboxQuery(adminActor, {
      sort: '-last_message_at',
      limit: 25,
    });
    expect(planContainsStage(allPlan.queryPlanner, 'COLLSCAN')).toBe(false);
    expect(planContainsStage(allPlan.queryPlanner, 'IXSCAN')).toBe(true);

    const myOpenPlan = await ticketRepo.explainInboxQuery(agentActor, {
      assigneeId: 'me',
      status: ['open'],
      sort: '-last_message_at',
      limit: 25,
    });
    expect(planContainsStage(myOpenPlan.queryPlanner, 'COLLSCAN')).toBe(false);
    expect(planContainsStage(myOpenPlan.queryPlanner, 'IXSCAN')).toBe(true);

    // 2. Cursor pagination across all 12 tickets as admin (page size 5 -> 5 + 5 + 2)
    const seenIds: string[] = [];
    let cursor: string | null = null;
    let pages = 0;
    do {
      const qs = cursor ? `?limit=5&cursor=${encodeURIComponent(cursor)}` : '?limit=5';
      const res = await request(app.getHttpServer())
        .get(`/api/v1/tickets${qs}`)
        .set('Authorization', `Bearer ${adminToken}`)
        .expect(200);
      const body = res.body as ApiSuccess<
        TicketResponse[],
        { request_id: string; limit: number; next_cursor: string | null; has_more: boolean }
      >;
      seenIds.push(...body.data.map((t) => t.id));
      cursor = body.meta.next_cursor;
      pages++;
    } while (cursor && pages < 10);

    expect(pages).toBe(3);
    expect(new Set(seenIds).size).toBe(12);

    // 3. Visibility scoping: Agent A only sees Team A tickets (6), never Team B tickets
    const agentAList = await request(app.getHttpServer())
      .get('/api/v1/tickets?limit=50')
      .set('Authorization', `Bearer ${agentAToken}`)
      .expect(200);
    const agentATickets = (agentAList.body as ApiSuccess<TicketResponse[]>).data;
    expect(agentATickets).toHaveLength(6);
    expect(agentATickets.every((t) => t.team_id === teamAId)).toBe(true);

    const agentACounts = await request(app.getHttpServer())
      .get('/api/v1/tickets/counts')
      .set('Authorization', `Bearer ${agentAToken}`)
      .expect(200);
    const countsData = (agentACounts.body as ApiSuccess<TicketCountsResponse>).data;
    expect(countsData.all).toBe(6);
    expect(countsData.mine).toBe(1);
    expect(countsData.unassigned).toBe(5);

    // 4. IDOR defense: Agent A requesting a Team B ticket receives 404 (not 403)
    const teamBList = await request(app.getHttpServer())
      .get('/api/v1/tickets?limit=50')
      .set('Authorization', `Bearer ${agentBToken}`)
      .expect(200);
    const teamBTicketId = (teamBList.body as ApiSuccess<TicketResponse[]>).data[0]!.id;

    const idorGet = await request(app.getHttpServer())
      .get(`/api/v1/tickets/${teamBTicketId}`)
      .set('Authorization', `Bearer ${agentAToken}`)
      .expect(404);
    expect((idorGet.body as ApiFailure).error.code).toBe('ticket_not_found');

    await request(app.getHttpServer())
      .patch(`/api/v1/tickets/${teamBTicketId}`)
      .set('Authorization', `Bearer ${agentAToken}`)
      .send({ priority: 'urgent' })
      .expect(404);

    await request(app.getHttpServer())
      .get(`/api/v1/tickets/${teamBTicketId}/activities`)
      .set('Authorization', `Bearer ${agentAToken}`)
      .expect(404);
  });

  it('enforces optimistic concurrency, status state machine, activities timeline, domain events, and cross-module bridges', async () => {
    const statusEvents: TicketStatusChangedEvent[] = [];
    const priorityEvents: TicketPriorityChangedEvent[] = [];
    eventEmitter.on(DOMAIN_EVENTS.TICKET_STATUS_CHANGED, (evt: TicketStatusChangedEvent) =>
      statusEvents.push(evt),
    );
    eventEmitter.on(DOMAIN_EVENTS.TICKET_PRIORITY_CHANGED, (evt: TicketPriorityChangedEvent) =>
      priorityEvents.push(evt),
    );

    const createRes = await request(app.getHttpServer())
      .post('/api/v1/tickets')
      .set('Authorization', `Bearer ${agentAToken}`)
      .send({
        contact_id: contactId,
        channel_id: channelId,
        subject: 'Lifecycle ticket',
        message: 'Initial lifecycle message',
        team_id: teamAId,
      })
      .expect(201);
    const ticket = (createRes.body as ApiSuccess<TicketResponse>).data;
    expect(ticket.status).toBe('new');
    expect(ticket.version).toBe(0);

    // PATCH with valid expected_version -> bumps version to 1 and emits priority_changed
    const patchOk = await request(app.getHttpServer())
      .patch(`/api/v1/tickets/${ticket.id}`)
      .set('Authorization', `Bearer ${agentAToken}`)
      .send({ priority: 'urgent', expected_version: 0 })
      .expect(200);
    expect((patchOk.body as ApiSuccess<TicketResponse>).data.version).toBe(1);
    expect(priorityEvents.some((e) => e.ticketId === ticket.id && e.to === 'urgent')).toBe(true);

    // PATCH with stale expected_version=0 -> 409 version_conflict
    const conflictRes = await request(app.getHttpServer())
      .patch(`/api/v1/tickets/${ticket.id}`)
      .set('Authorization', `Bearer ${agentAToken}`)
      .send({ subject: 'Stale write', expected_version: 0 })
      .expect(409);
    expect((conflictRes.body as ApiFailure).error.code).toBe('version_conflict');

    // Invalid transition new -> resolved -> 409 invalid_status_transition
    const invalidTrans = await request(app.getHttpServer())
      .post(`/api/v1/tickets/${ticket.id}/status`)
      .set('Authorization', `Bearer ${agentAToken}`)
      .send({ status: 'resolved', expected_version: 1 })
      .expect(409);
    expect((invalidTrans.body as ApiFailure).error.code).toBe('invalid_status_transition');

    // Valid transitions: new -> open -> resolved -> open (reopen) -> resolved -> closed
    const s1 = await request(app.getHttpServer())
      .post(`/api/v1/tickets/${ticket.id}/status`)
      .set('Authorization', `Bearer ${agentAToken}`)
      .send({ status: 'open', expected_version: 1 })
      .expect(200);
    expect((s1.body as ApiSuccess<TicketResponse>).data.version).toBe(2);

    await request(app.getHttpServer())
      .post(`/api/v1/tickets/${ticket.id}/status`)
      .set('Authorization', `Bearer ${agentAToken}`)
      .send({ status: 'resolved', reason: 'Solved', expected_version: 2 })
      .expect(200);

    await request(app.getHttpServer())
      .post(`/api/v1/tickets/${ticket.id}/status`)
      .set('Authorization', `Bearer ${agentAToken}`)
      .send({ status: 'open', reason: 'Follow up', expected_version: 3 })
      .expect(200);

    await request(app.getHttpServer())
      .post(`/api/v1/tickets/${ticket.id}/status`)
      .set('Authorization', `Bearer ${agentAToken}`)
      .send({ status: 'resolved', expected_version: 4 })
      .expect(200);

    await request(app.getHttpServer())
      .post(`/api/v1/tickets/${ticket.id}/status`)
      .set('Authorization', `Bearer ${agentAToken}`)
      .send({ status: 'closed', expected_version: 5 })
      .expect(200);

    // closed -> open forbidden (409)
    await request(app.getHttpServer())
      .post(`/api/v1/tickets/${ticket.id}/status`)
      .set('Authorization', `Bearer ${agentAToken}`)
      .send({ status: 'open' })
      .expect(409);

    // Check activities timeline recorded every state change
    const actRes = await request(app.getHttpServer())
      .get(`/api/v1/tickets/${ticket.id}/activities`)
      .set('Authorization', `Bearer ${agentAToken}`)
      .expect(200);
    const activities = (actRes.body as ApiSuccess<TicketActivityResponse[]>).data;
    expect(activities.map((a) => a.type)).toEqual([
      'created',
      'priority_changed',
      'status_changed',
      'status_changed',
      'reopened',
      'status_changed',
      'status_changed',
    ]);
    expect(statusEvents.filter((e) => e.ticketId === ticket.id)).toHaveLength(5);

    // Verify live ContactsModule bridge returns recent_tickets
    const contactDetailRes = await request(app.getHttpServer())
      .get(`/api/v1/contacts/${contactId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    const contactDetail = (contactDetailRes.body as ApiSuccess<ContactDetailResponse>).data;
    expect(contactDetail.recent_tickets.length).toBeGreaterThanOrEqual(1);

    // Verify live TeamsModule open-tickets guard blocks deleting Team B while open tickets exist
    const deleteTeamConflict = await request(app.getHttpServer())
      .delete(`/api/v1/teams/${teamBId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(409);
    expect((deleteTeamConflict.body as ApiFailure).error.code).toBe('has_open_tickets');
  });
});
