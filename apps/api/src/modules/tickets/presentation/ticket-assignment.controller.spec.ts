import { randomBytes } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { Test } from '@nestjs/testing';
import type {
  AuthTokensResponse,
  ChannelResponse,
  ContactResponse,
  TeamResponse,
  TicketActivityResponse,
  TicketMessageResponse,
  TicketResponse,
} from '@kconnect/shared';
import request from 'supertest';
import type { App } from 'supertest/types';
import { AppModule } from '../../../app.module';
import { configureApplication } from '../../../bootstrap.util';
import {
  DOMAIN_EVENTS,
  type TicketAssignedEvent,
  type TicketTransferredEvent,
} from '../../../common/events/domain-events.constants';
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
  error: { code: string; message: string };
}

describe('FR-RTE-001, FR-RTE-002 & T1.8.1..T1.8.4 (T-RTE-02) Atomic claim, assign, transfer & load counter concurrency suite', () => {
  jest.setTimeout(60_000);

  let mongo: TestMongoContext;
  let app: INestApplication<App>;
  let restoreEnv: () => void;
  let userRepo: UserRepository;
  let eventEmitter: EventEmitter2;

  let adminToken: string;
  let leadToken: string;
  let teamAlphaId: string;
  let teamBetaId: string;
  let channelId: string;
  let contactId: string;

  const agents: Array<{ id: string; token: string }> = [];
  let ipCounter = 1;
  const nextIp = (): string => `10.50.0.${ipCounter++}`;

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
      RATE_LIMIT_LOGIN_PER_MIN: '100',
      RATE_LIMIT_GENERAL_PER_MIN: '1000',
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

    userRepo = moduleRef.get<UserRepository>(USER_REPOSITORY);
    eventEmitter = moduleRef.get<EventEmitter2>(EventEmitter2);
    const hasher = moduleRef.get<PasswordHasherService>(PasswordHasherService);
    const pw = await hasher.hash('StrongPass123!');

    await userRepo.create({
      email: 'admin@assign.test',
      fullName: 'Assign Admin',
      passwordHash: pw,
      role: 'admin',
      status: 'active',
    });
    const leadUser = await userRepo.create({
      email: 'lead@assign.test',
      fullName: 'Team Lead',
      passwordHash: pw,
      role: 'agent',
      status: 'active',
    });

    adminToken = (await loginAs('admin@assign.test', 'StrongPass123!')).access_token;
    leadToken = (await loginAs('lead@assign.test', 'StrongPass123!')).access_token;

    const teamAlphaRes = await request(app.getHttpServer())
      .post('/api/v1/teams')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ name: 'Alpha Queue' })
      .expect(201);
    teamAlphaId = (teamAlphaRes.body as ApiSuccess<TeamResponse>).data.id;

    const teamBetaRes = await request(app.getHttpServer())
      .post('/api/v1/teams')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ name: 'Beta Specialists' })
      .expect(201);
    teamBetaId = (teamBetaRes.body as ApiSuccess<TeamResponse>).data.id;

    // Create 20 agents in Alpha Queue for the 20-way T-RTE-02 claim race
    const membersPayload: Array<{ user_id: string; role: 'member' | 'lead' }> = [
      { user_id: leadUser.id, role: 'lead' },
    ];
    for (let i = 0; i < 20; i++) {
      const u = await userRepo.create({
        email: `racer${i}@assign.test`,
        fullName: `Racer ${i}`,
        passwordHash: pw,
        role: 'agent',
        status: 'active',
      });
      const tok = (await loginAs(`racer${i}@assign.test`, 'StrongPass123!')).access_token;
      agents.push({ id: u.id, token: tok });
      membersPayload.push({ user_id: u.id, role: 'member' });
    }

    await request(app.getHttpServer())
      .put(`/api/v1/teams/${teamAlphaId}/members`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ members: membersPayload })
      .expect(200);

    const chRes = await request(app.getHttpServer())
      .post('/api/v1/channels')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        name: 'Assign Chat',
        allowed_origins: ['https://shop.example.com'],
        default_team_id: teamAlphaId,
      })
      .expect(201);
    channelId = (chRes.body as ApiSuccess<ChannelResponse>).data.id;

    const contactRes = await request(app.getHttpServer())
      .post('/api/v1/contacts')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ name: 'VIP Buyer', email: 'vip.buyer@example.com' })
      .expect(201);
    contactId = (contactRes.body as ApiSuccess<ContactResponse>).data.id;
  });

  afterAll(async () => {
    await app?.close();
    await mongo?.cleanup();
    restoreEnv?.();
  });

  it('T-RTE-02: 20 parallel claims yield exactly 1 winner and 19 already_assigned conflicts with exact open_ticket_count', async () => {
    const createRes = await request(app.getHttpServer())
      .post('/api/v1/tickets')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        contact_id: contactId,
        channel_id: channelId,
        subject: 'Race claim ticket',
        message: 'First come first served',
        team_id: teamAlphaId,
      })
      .expect(201);
    const ticketId = (createRes.body as ApiSuccess<TicketResponse>).data.id;

    const results = await Promise.all(
      agents.map((agent) =>
        request(app.getHttpServer())
          .post(`/api/v1/tickets/${ticketId}/claim`)
          .set('Authorization', `Bearer ${agent.token}`),
      ),
    );

    const winners = results.filter((r) => r.status === 200);
    const conflicts = results.filter((r) => r.status === 409);
    expect(winners).toHaveLength(1);
    expect(conflicts).toHaveLength(19);
    for (const loser of conflicts) {
      expect((loser.body as ApiFailure).error.code).toBe('already_assigned');
    }

    const winnerTicket = (winners[0]!.body as ApiSuccess<TicketResponse>).data;
    expect(winnerTicket.assignee_id).toBeTruthy();
    expect(winnerTicket.status).toBe('open');

    // Verify ONLY the winning agent has open_ticket_count === 1; all 19 others have 0
    const allUsers = await userRepo.findByIds(agents.map((a) => a.id));
    const totalCount = allUsers.reduce((sum, u) => sum + u.openTicketCount, 0);
    expect(totalCount).toBe(1);
    const winnerUser = allUsers.find((u) => u.id === winnerTicket.assignee_id);
    expect(winnerUser?.openTicketCount).toBe(1);
  });

  it('enforces assign RBAC, transfer with mandatory handover note & system message, and load counter consistency across full lifecycle + parallel reassignments', async () => {
    const assignedEvents: TicketAssignedEvent[] = [];
    const transferredEvents: TicketTransferredEvent[] = [];
    eventEmitter.on(DOMAIN_EVENTS.TICKET_ASSIGNED, (e: TicketAssignedEvent) =>
      assignedEvents.push(e),
    );
    eventEmitter.on(DOMAIN_EVENTS.TICKET_TRANSFERRED, (e: TicketTransferredEvent) =>
      transferredEvents.push(e),
    );

    const agent0 = agents[0]!;
    const agent1 = agents[1]!;
    const agent2 = agents[2]!;

    const createRes = await request(app.getHttpServer())
      .post('/api/v1/tickets')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        contact_id: contactId,
        channel_id: channelId,
        subject: 'Transfer & Assign ticket',
        message: 'Need billing specialist',
        team_id: teamAlphaId,
      })
      .expect(201);
    const ticketId = (createRes.body as ApiSuccess<TicketResponse>).data.id;

    // Regular agent CANNOT assign to someone else -> 403 forbidden
    await request(app.getHttpServer())
      .post(`/api/v1/tickets/${ticketId}/assign`)
      .set('Authorization', `Bearer ${agent0.token}`)
      .send({ assignee_id: agent1.id })
      .expect(403);

    // Team lead CAN assign within team Alpha -> 200
    const before1 = (await userRepo.findById(agent1.id))!.openTicketCount;
    await request(app.getHttpServer())
      .post(`/api/v1/tickets/${ticketId}/assign`)
      .set('Authorization', `Bearer ${leadToken}`)
      .send({ assignee_id: agent1.id })
      .expect(200);
    expect((await userRepo.findById(agent1.id))!.openTicketCount).toBe(before1 + 1);

    // Parallel reassignments across agent0, agent1, agent2 -> net counter delta across all 3 stays +1
    const baseSum =
      (await userRepo.findById(agent0.id))!.openTicketCount +
      (await userRepo.findById(agent1.id))!.openTicketCount +
      (await userRepo.findById(agent2.id))!.openTicketCount;

    await Promise.all([
      request(app.getHttpServer())
        .post(`/api/v1/tickets/${ticketId}/assign`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ assignee_id: agent0.id })
        .expect(200),
      request(app.getHttpServer())
        .post(`/api/v1/tickets/${ticketId}/assign`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ assignee_id: agent2.id })
        .expect(200),
      request(app.getHttpServer())
        .post(`/api/v1/tickets/${ticketId}/assign`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ assignee_id: agent1.id })
        .expect(200),
    ]);

    const afterParallelSum =
      (await userRepo.findById(agent0.id))!.openTicketCount +
      (await userRepo.findById(agent1.id))!.openTicketCount +
      (await userRepo.findById(agent2.id))!.openTicketCount;
    expect(afterParallelSum).toBe(baseSum);

    // Transfer to Beta team without note -> 400 validation_failed
    await request(app.getHttpServer())
      .post(`/api/v1/tickets/${ticketId}/transfer`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ team_id: teamBetaId })
      .expect(400);

    // Transfer to Beta team with handover note -> releases previous agent capacity, writes activity + system message + event
    const currentTicket = (
      (
        await request(app.getHttpServer())
          .get(`/api/v1/tickets/${ticketId}`)
          .set('Authorization', `Bearer ${adminToken}`)
          .expect(200)
      ).body as ApiSuccess<TicketResponse>
    ).data;
    const prevAssigneeId = currentTicket.assignee_id!;
    const prevAssigneeLoad = (await userRepo.findById(prevAssigneeId))!.openTicketCount;

    const transferRes = await request(app.getHttpServer())
      .post(`/api/v1/tickets/${ticketId}/transfer`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        team_id: teamBetaId,
        note: 'Needs billing access to refund invoice #901',
      })
      .expect(200);
    const transferred = (transferRes.body as ApiSuccess<TicketResponse>).data;
    expect(transferred.team_id).toBe(teamBetaId);
    expect(transferred.assignee_id).toBeNull();
    expect((await userRepo.findById(prevAssigneeId))!.openTicketCount).toBe(prevAssigneeLoad - 1);

    // Verify system handover message and activity recorded
    const msgsRes = await request(app.getHttpServer())
      .get(`/api/v1/tickets/${ticketId}/messages`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    const msgs = (msgsRes.body as ApiSuccess<TicketMessageResponse[]>).data;
    expect(
      msgs.some(
        (m) =>
          m.sender_type === 'system' &&
          m.type === 'event' &&
          m.is_internal === true &&
          m.content.includes('Needs billing access to refund invoice #901'),
      ),
    ).toBe(true);

    const actsRes = await request(app.getHttpServer())
      .get(`/api/v1/tickets/${ticketId}/activities`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    const acts = (actsRes.body as ApiSuccess<TicketActivityResponse[]>).data;
    expect(acts.some((a) => a.type === 'transferred')).toBe(true);
    expect(transferredEvents.some((e) => e.ticketId === ticketId)).toBe(true);
    expect(assignedEvents.some((e) => e.ticketId === ticketId)).toBe(true);

    // Assign to agent2 then resolve (-1) -> reopen (+1) -> resolve (-1) -> close (stays 0 delta)
    const beforeResolve = (await userRepo.findById(agent2.id))!.openTicketCount;
    await request(app.getHttpServer())
      .post(`/api/v1/tickets/${ticketId}/assign`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ assignee_id: agent2.id })
      .expect(200);
    expect((await userRepo.findById(agent2.id))!.openTicketCount).toBe(beforeResolve + 1);

    await request(app.getHttpServer())
      .post(`/api/v1/tickets/${ticketId}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'resolved' })
      .expect(200);
    expect((await userRepo.findById(agent2.id))!.openTicketCount).toBe(beforeResolve);

    await request(app.getHttpServer())
      .post(`/api/v1/tickets/${ticketId}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'open' })
      .expect(200);
    expect((await userRepo.findById(agent2.id))!.openTicketCount).toBe(beforeResolve + 1);

    await request(app.getHttpServer())
      .post(`/api/v1/tickets/${ticketId}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'resolved' })
      .expect(200);
    await request(app.getHttpServer())
      .post(`/api/v1/tickets/${ticketId}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'closed' })
      .expect(200);
    expect((await userRepo.findById(agent2.id))!.openTicketCount).toBe(beforeResolve);
  });
});
