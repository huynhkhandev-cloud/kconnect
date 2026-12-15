import { randomBytes } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { Test } from '@nestjs/testing';
import type {
  AuthTokensResponse,
  CategoryResponse,
  ChannelResponse,
  ContactResponse,
  RoutingRuleResponse,
  SimulateRoutingResponse,
  TeamResponse,
  TicketActivityResponse,
  TicketResponse,
} from '@kconnect/shared';
import request from 'supertest';
import type { App } from 'supertest/types';
import { AppModule } from '../../../app.module';
import { configureApplication } from '../../../bootstrap.util';
import {
  DOMAIN_EVENTS,
  type RoutingTeamSelectedEvent,
} from '../../../common/events/domain-events.constants';
import { MAIL_PORT, type MailPort } from '../../../common/mail/mail.port';
import {
  startTestMongoReplSet,
  type TestMongoContext,
} from '../../../../test/helpers/mongo-replset.util';
import { PasswordHasherService } from '../../auth';
import { USER_REPOSITORY, type UserRepository } from '../../users';
import { LoadReconcilerJob } from '../application/load-reconciler.job';
import { QueueDrainerJob } from '../application/queue-drainer.job';
import { RoutingOrchestratorService } from '../application/routing-orchestrator.service';

interface ApiSuccess<T> {
  success: true;
  data: T;
  error: null;
  meta: { request_id: string };
}

describe('S2.2, S2.3 & S2.4 Routing rules, simulator, assignment strategies, queue & unavailability suite', () => {
  jest.setTimeout(60_000);

  let mongo: TestMongoContext;
  let app: INestApplication<App>;
  let restoreEnv: () => void;
  let userRepo: UserRepository;
  let events: EventEmitter2;
  let orchestrator: RoutingOrchestratorService;
  let drainerJob: QueueDrainerJob;
  let reconcilerJob: LoadReconcilerJob;

  let adminToken: string;
  let channelId: string;
  let contactId: string;
  let agent1Id: string;
  let agent2Id: string;
  let agent3Id: string;
  let agent1Token: string;
  let agent2Token: string;

  let ipSeq = 1;
  const nextIp = (): string => `10.52.0.${ipSeq++}`;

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

    userRepo = app.get<UserRepository>(USER_REPOSITORY);
    events = app.get(EventEmitter2);
    orchestrator = app.get(RoutingOrchestratorService);
    drainerJob = app.get(QueueDrainerJob);
    reconcilerJob = app.get(LoadReconcilerJob);

    const hasher = app.get(PasswordHasherService);
    const pw = await hasher.hash('RoutingPass#2026!');

    const admin = await userRepo.create({
      email: 'admin@routing.test',
      passwordHash: pw,
      fullName: 'Routing Admin',
      role: 'admin',
      status: 'active',
    });
    const a1 = await userRepo.create({
      email: 'a1@routing.test',
      passwordHash: pw,
      fullName: 'Agent One',
      role: 'agent',
      status: 'active',
      maxConcurrentTickets: 5,
    });
    const a2 = await userRepo.create({
      email: 'a2@routing.test',
      passwordHash: pw,
      fullName: 'Agent Two',
      role: 'agent',
      status: 'active',
      maxConcurrentTickets: 5,
    });
    const a3 = await userRepo.create({
      email: 'a3@routing.test',
      passwordHash: pw,
      fullName: 'Agent Three',
      role: 'agent',
      status: 'active',
      maxConcurrentTickets: 5,
    });

    agent1Id = a1.id;
    agent2Id = a2.id;
    agent3Id = a3.id;

    adminToken = await loginAs(admin.email, 'RoutingPass#2026!');
    agent1Token = await loginAs(a1.email, 'RoutingPass#2026!');
    agent2Token = await loginAs(a2.email, 'RoutingPass#2026!');

    const chRes = await request(app.getHttpServer())
      .post('/api/v1/channels')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        name: 'Support Web',
        type: 'web_chat',
        allowed_origins: ['https://app.example.com'],
      })
      .expect(201);
    channelId = (chRes.body as ApiSuccess<ChannelResponse>).data.id;

    const ctRes = await request(app.getHttpServer())
      .post('/api/v1/contacts')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        name: 'VIP Buyer',
        email: 'buyer@enterprise.io',
        custom_fields: { plan: 'enterprise' },
      })
      .expect(201);
    contactId = (ctRes.body as ApiSuccess<ContactResponse>).data.id;
  });

  afterAll(async () => {
    await app.close();
    await mongo.cleanup();
    restoreEnv();
  });

  it('T-RTE-05 & T2.2.2 & T2.2.4: enforces rule order, stop_on_match composition, ReDoS rejection, and side-effect-free simulator', async () => {
    const billingTeamRes = await request(app.getHttpServer())
      .post('/api/v1/teams')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ name: 'Billing Ops', assignment_strategy: 'manual' })
      .expect(201);
    const billingTeamId = (billingTeamRes.body as ApiSuccess<TeamResponse>).data.id;

    const catRes = await request(app.getHttpServer())
      .post('/api/v1/categories')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ name: 'Invoices', default_team_id: billingTeamId })
      .expect(201);
    const invoicesCatId = (catRes.body as ApiSuccess<CategoryResponse>).data.id;

    // Unsafe ReDoS regex rejected 400
    await request(app.getHttpServer())
      .post('/api/v1/routing-rules')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        name: 'Evil ReDoS Rule',
        position: 1,
        conditions: {
          match: 'all',
          items: [{ field: 'message.content', operator: 'matches', value: '(a+)+$' }],
        },
        target: { priority: 'urgent' },
      })
      .expect(400);

    // Rule 1 (position 1, stop_on_match: false): enterprise contact -> priority high & category Invoices
    const r1Res = await request(app.getHttpServer())
      .post('/api/v1/routing-rules')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        name: 'Enterprise priority boost',
        position: 1,
        stop_on_match: false,
        conditions: {
          match: 'all',
          items: [{ field: 'contact.custom_fields.plan', operator: 'eq', value: 'enterprise' }],
        },
        target: { priority: 'high', category_id: invoicesCatId },
      })
      .expect(201);
    const r1 = (r1Res.body as ApiSuccess<RoutingRuleResponse>).data;

    // Rule 2 (position 2, stop_on_match: true): keyword refund -> Billing Ops team
    const r2Res = await request(app.getHttpServer())
      .post('/api/v1/routing-rules')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        name: 'Refund to Billing Ops',
        position: 2,
        stop_on_match: true,
        conditions: {
          match: 'any',
          items: [{ field: 'message.content', operator: 'matches', value: 'refund|chargeback' }],
        },
        target: { team_id: billingTeamId },
      })
      .expect(201);
    const r2 = (r2Res.body as ApiSuccess<RoutingRuleResponse>).data;

    // Simulate endpoint dry run: verify composed match + ZERO DB side effects
    const adjustSpy = jest.spyOn(userRepo, 'adjustOpenTicketCount');
    const simRes = await request(app.getHttpServer())
      .post('/api/v1/routing-rules/simulate')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        channel_id: channelId,
        contact: { email: 'buyer@enterprise.io', custom_fields: { plan: 'enterprise' } },
        message: { content: 'I need a refund on my invoice' },
      })
      .expect(200);
    const sim = (simRes.body as ApiSuccess<SimulateRoutingResponse>).data;
    expect(sim.matched_rules.map((m) => m.rule_id)).toEqual([r1.id, r2.id]);
    expect(sim.winning_rule_id).toBe(r2.id);
    expect(sim.selected_team_id).toBe(billingTeamId);
    expect(sim.selection_source).toBe('routing_rule');
    expect(sim.suggested_priority).toBe('high');
    expect(sim.suggested_category_id).toBe(invoicesCatId);
    expect(adjustSpy).not.toHaveBeenCalled();
    adjustSpy.mockRestore();

    // Live ticket creation applies composed rules, emits routing.team_selected & logs rule_applied
    const teamSelectedEvents: RoutingTeamSelectedEvent[] = [];
    const listener = (evt: RoutingTeamSelectedEvent) => teamSelectedEvents.push(evt);
    events.on(DOMAIN_EVENTS.ROUTING_TEAM_SELECTED, listener);

    const createRes = await request(app.getHttpServer())
      .post('/api/v1/tickets')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        contact_id: contactId,
        channel_id: channelId,
        subject: 'Refund question',
        message: 'Please issue a refund for order 42',
      })
      .expect(201);
    events.off(DOMAIN_EVENTS.ROUTING_TEAM_SELECTED, listener);

    const ticket = (createRes.body as ApiSuccess<TicketResponse>).data;
    expect(ticket.team_id).toBe(billingTeamId);
    expect(ticket.priority).toBe('high');
    expect(ticket.category_id).toBe(invoicesCatId);
    expect(
      teamSelectedEvents.some((e) => e.ticketId === ticket.id && e.teamId === billingTeamId),
    ).toBe(true);

    const actRes = await request(app.getHttpServer())
      .get(`/api/v1/tickets/${ticket.id}/activities`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    const activities = (actRes.body as ApiSuccess<TicketActivityResponse[]>).data;
    expect(activities.some((a) => a.type === 'rule_applied')).toBe(true);

    // Cleanup rules so subsequent strategy tests use explicit teams cleanly
    await request(app.getHttpServer())
      .delete(`/api/v1/routing-rules/${r1.id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    await request(app.getHttpServer())
      .delete(`/api/v1/routing-rules/${r2.id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
  });

  it('T-RTE-01: two simultaneous tickets with 1 eligible agent at capacity 1 assign exactly one and queue the other', async () => {
    const teamRes = await request(app.getHttpServer())
      .post('/api/v1/teams')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ name: 'Cap1 Team', assignment_strategy: 'least_loaded', no_agent_behavior: 'queue' })
      .expect(201);
    const capTeamId = (teamRes.body as ApiSuccess<TeamResponse>).data.id;

    await request(app.getHttpServer())
      .put(`/api/v1/teams/${capTeamId}/members`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ members: [{ user_id: agent1Id, role: 'member' }] })
      .expect(200);

    // Set agent1 online with max_concurrent_tickets = 1 and open_ticket_count = 0
    await userRepo.setOpenTicketCount(agent1Id, 0);
    await userRepo.update(agent1Id, { maxConcurrentTickets: 1 });
    await userRepo.updateAvailability(agent1Id, 'online', new Date());

    const [res1, res2] = await Promise.all([
      request(app.getHttpServer())
        .post('/api/v1/tickets')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          contact_id: contactId,
          channel_id: channelId,
          team_id: capTeamId,
          subject: 'Race ticket 1',
          message: 'Concurrent 1',
        })
        .expect(201),
      request(app.getHttpServer())
        .post('/api/v1/tickets')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          contact_id: contactId,
          channel_id: channelId,
          team_id: capTeamId,
          subject: 'Race ticket 2',
          message: 'Concurrent 2',
        })
        .expect(201),
    ]);

    const t1 = (res1.body as ApiSuccess<TicketResponse>).data;
    const t2 = (res2.body as ApiSuccess<TicketResponse>).data;
    const assigned = [t1, t2].filter((t) => t.assignee_id === agent1Id);
    const queued = [t1, t2].filter((t) => t.assignee_id === null);

    expect(assigned).toHaveLength(1);
    expect(queued).toHaveLength(1);
    expect(queued[0]!.queued_at).not.toBeNull();

    const agentAfter = await userRepo.findById(agent1Id);
    expect(agentAfter?.openTicketCount).toBe(1);

    // Resolving the assigned ticket triggers queue drainer -> queued ticket gets assigned immediately!
    await request(app.getHttpServer())
      .post(`/api/v1/tickets/${assigned[0]!.id}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'resolved' })
      .expect(200);

    await drainerJob.runOnce();
    const drainedRes = await request(app.getHttpServer())
      .get(`/api/v1/tickets/${queued[0]!.id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect((drainedRes.body as ApiSuccess<TicketResponse>).data.assignee_id).toBe(agent1Id);

    // Resolve second ticket to leave clean state
    await request(app.getHttpServer())
      .post(`/api/v1/tickets/${queued[0]!.id}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'resolved' })
      .expect(200);
  });

  it('T-RTE-03: round-robin with 3 online agents and 6 tickets distributes exactly 2 each', async () => {
    const rrTeamRes = await request(app.getHttpServer())
      .post('/api/v1/teams')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        name: 'Round Robin Team',
        assignment_strategy: 'round_robin',
        is_sticky_assignment: false,
      })
      .expect(201);
    const rrTeamId = (rrTeamRes.body as ApiSuccess<TeamResponse>).data.id;

    await request(app.getHttpServer())
      .put(`/api/v1/teams/${rrTeamId}/members`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        members: [
          { user_id: agent1Id, role: 'member' },
          { user_id: agent2Id, role: 'member' },
          { user_id: agent3Id, role: 'member' },
        ],
      })
      .expect(200);

    for (const id of [agent1Id, agent2Id, agent3Id]) {
      await userRepo.setOpenTicketCount(id, 0);
      await userRepo.update(id, { maxConcurrentTickets: 5 });
      await userRepo.updateAvailability(id, 'online', new Date());
    }

    const counts = new Map<string, number>();
    const createdIds: string[] = [];
    for (let i = 0; i < 6; i++) {
      const res = await request(app.getHttpServer())
        .post('/api/v1/tickets')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          contact_id: contactId,
          channel_id: channelId,
          team_id: rrTeamId,
          subject: `RR Ticket ${i + 1}`,
          message: `Message ${i + 1}`,
        })
        .expect(201);
      const t = (res.body as ApiSuccess<TicketResponse>).data;
      createdIds.push(t.id);
      expect(t.assignee_id).not.toBeNull();
      counts.set(t.assignee_id!, (counts.get(t.assignee_id!) ?? 0) + 1);
    }

    expect(counts.get(agent1Id)).toBe(2);
    expect(counts.get(agent2Id)).toBe(2);
    expect(counts.get(agent3Id)).toBe(2);

    // Test LoadReconcilerJob heals artificial drift
    await userRepo.setOpenTicketCount(agent1Id, 99);
    const report = await reconcilerJob.runOnce();
    expect(report.skippedDueToLock).toBe(false);
    expect(report.drifts.some((d) => d.userId === agent1Id && d.storedCount === 99)).toBe(true);
    const healed = await userRepo.findById(agent1Id);
    expect(healed?.openTicketCount).toBe(2);

    // Cleanup tickets
    for (const id of createdIds) {
      await request(app.getHttpServer())
        .post(`/api/v1/tickets/${id}/status`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ status: 'resolved' })
        .expect(200);
    }
  });

  it('T-RTE-04 & fallback_team & sticky: redistributes when agent goes offline, respects sticky & fallback', async () => {
    const fallbackTeamRes = await request(app.getHttpServer())
      .post('/api/v1/teams')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ name: 'Fallback Team', assignment_strategy: 'least_loaded' })
      .expect(201);
    const fallbackTeamId = (fallbackTeamRes.body as ApiSuccess<TeamResponse>).data.id;

    await request(app.getHttpServer())
      .put(`/api/v1/teams/${fallbackTeamId}/members`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ members: [{ user_id: agent3Id, role: 'member' }] })
      .expect(200);

    const primaryTeamRes = await request(app.getHttpServer())
      .post('/api/v1/teams')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        name: 'Redistribute Team',
        assignment_strategy: 'least_loaded',
        is_sticky_assignment: true,
        no_agent_behavior: 'fallback_team',
        fallback_team_id: fallbackTeamId,
        fallback_after_minutes: 5,
        agent_unavailable_policy: 'redistribute',
      })
      .expect(201);
    const primaryTeamId = (primaryTeamRes.body as ApiSuccess<TeamResponse>).data.id;

    await request(app.getHttpServer())
      .put(`/api/v1/teams/${primaryTeamId}/members`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        members: [
          { user_id: agent1Id, role: 'member' },
          { user_id: agent2Id, role: 'member' },
        ],
      })
      .expect(200);

    await userRepo.setOpenTicketCount(agent1Id, 0);
    await userRepo.setOpenTicketCount(agent2Id, 0);
    await userRepo.setOpenTicketCount(agent3Id, 0);
    await userRepo.updateAvailability(agent1Id, 'online', new Date());
    await userRepo.updateAvailability(agent2Id, 'offline', new Date());
    await userRepo.updateAvailability(agent3Id, 'online', new Date());

    // Create ticket -> assigned to agent1 (only online agent in primaryTeam)
    const tRes = await request(app.getHttpServer())
      .post('/api/v1/tickets')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        contact_id: contactId,
        channel_id: channelId,
        team_id: primaryTeamId,
        subject: 'Redistribute test',
        message: 'Hello',
      })
      .expect(201);
    const ticket = (tRes.body as ApiSuccess<TicketResponse>).data;
    expect(ticket.assignee_id).toBe(agent1Id);

    // Bring agent2 online and take agent1 offline via API -> T-RTE-04 redistributes to agent2!
    await request(app.getHttpServer())
      .put('/api/v1/users/me/availability')
      .set('Authorization', `Bearer ${agent2Token}`)
      .send({ availability: 'online' })
      .expect(200);

    await request(app.getHttpServer())
      .put('/api/v1/users/me/availability')
      .set('Authorization', `Bearer ${agent1Token}`)
      .send({ availability: 'offline' })
      .expect(200);

    // Wait microtask / trigger orchestrator check
    await orchestrator.handleAgentUnavailable(agent1Id);
    const afterRes = await request(app.getHttpServer())
      .get(`/api/v1/tickets/${ticket.id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect((afterRes.body as ApiSuccess<TicketResponse>).data.assignee_id).toBe(agent2Id);

    // Now take agent2 offline too and open a new ticket -> queued -> after fallback_after_minutes, drainer moves it to fallbackTeam & assigns agent3!
    await userRepo.updateAvailability(agent2Id, 'offline', new Date());
    const qRes = await request(app.getHttpServer())
      .post('/api/v1/tickets')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        contact_id: contactId,
        channel_id: channelId,
        team_id: primaryTeamId,
        subject: 'Fallback queued ticket',
        message: 'Waiting in queue',
      })
      .expect(201);
    const queuedTicket = (qRes.body as ApiSuccess<TicketResponse>).data;
    expect(queuedTicket.assignee_id).toBeNull();
    expect(queuedTicket.queued_at).not.toBeNull();

    // Advance clock 10 minutes into the future and run QueueDrainerJob
    const future = new Date(Date.now() + 10 * 60_000);
    const drainReport = await drainerJob.runOnce(future);
    expect(drainReport.fallbackCount).toBeGreaterThanOrEqual(1);

    const movedRes = await request(app.getHttpServer())
      .get(`/api/v1/tickets/${queuedTicket.id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    const moved = (movedRes.body as ApiSuccess<TicketResponse>).data;
    expect(moved.team_id).toBe(fallbackTeamId);
    expect(moved.assignee_id).toBe(agent3Id);
  });

  it('S4.2 / FR-RTE-007: skill_based strategy matches agent skills & language, enforces concurrency cap, and falls back per team policy', async () => {
    // 1. Create categories whose slugs derive required skills
    const billCatRes = await request(app.getHttpServer())
      .post('/api/v1/categories')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ name: 'Billing Skill', slug: 'billing-skill' })
      .expect(201);
    const billCatId = (billCatRes.body as ApiSuccess<{ id: string }>).data.id;

    const techCatRes = await request(app.getHttpServer())
      .post('/api/v1/categories')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ name: 'Tech Skill', slug: 'tech-skill' })
      .expect(201);
    const techCatId = (techCatRes.body as ApiSuccess<{ id: string }>).data.id;

    // 2. Create fallback team (agent3) and skill_based primary team (agent1 + agent2)
    const fbTeamRes = await request(app.getHttpServer())
      .post('/api/v1/teams')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ name: 'Skill Fallback Team', assignment_strategy: 'least_loaded' })
      .expect(201);
    const fbTeamId = (fbTeamRes.body as ApiSuccess<TeamResponse>).data.id;

    const skillTeamRes = await request(app.getHttpServer())
      .post('/api/v1/teams')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        name: 'Skill Based Team',
        assignment_strategy: 'skill_based',
        is_sticky_assignment: false,
        no_agent_behavior: 'fallback_team',
        fallback_team_id: fbTeamId,
        fallback_after_minutes: 5,
      })
      .expect(201);
    const skillTeamId = (skillTeamRes.body as ApiSuccess<TeamResponse>).data.id;

    await request(app.getHttpServer())
      .put(`/api/v1/teams/${skillTeamId}/members`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        members: [
          { user_id: agent1Id, role: 'member' },
          { user_id: agent2Id, role: 'member' },
        ],
      })
      .expect(200);
    await request(app.getHttpServer())
      .put(`/api/v1/teams/${fbTeamId}/members`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ members: [{ user_id: agent3Id, role: 'member' }] })
      .expect(200);

    // 3. Configure skills & languages via PATCH /users/:id
    await request(app.getHttpServer())
      .patch(`/api/v1/users/${agent1Id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ skills: ['billing-skill', 'vip'], languages: ['vi'], max_concurrent_tickets: 1 })
      .expect(200);
    await request(app.getHttpServer())
      .patch(`/api/v1/users/${agent2Id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ skills: ['tech-skill'], languages: ['en'], max_concurrent_tickets: 5 })
      .expect(200);
    await request(app.getHttpServer())
      .patch(`/api/v1/users/${agent3Id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ skills: [], languages: ['vi', 'en'], max_concurrent_tickets: 5 })
      .expect(200);

    await userRepo.setOpenTicketCount(agent1Id, 0);
    await userRepo.setOpenTicketCount(agent2Id, 0);
    await userRepo.setOpenTicketCount(agent3Id, 0);
    await userRepo.updateAvailability(agent1Id, 'online', new Date());
    await userRepo.updateAvailability(agent2Id, 'online', new Date());
    await userRepo.updateAvailability(agent3Id, 'online', new Date());

    // Create Vietnamese contact & English contact
    const viContactRes = await request(app.getHttpServer())
      .post('/api/v1/contacts')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ name: 'Khach VI', email: 'khach-vi@example.com', locale: 'vi' })
      .expect(201);
    const viContactId = (viContactRes.body as ApiSuccess<{ id: string }>).data.id;

    const enContactRes = await request(app.getHttpServer())
      .post('/api/v1/contacts')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ name: 'Customer EN', email: 'cust-en@example.com', locale: 'en' })
      .expect(201);
    const enContactId = (enContactRes.body as ApiSuccess<{ id: string }>).data.id;

    // 4. EN technical ticket -> routes strictly to agent2
    const techTicketRes = await request(app.getHttpServer())
      .post('/api/v1/tickets')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        contact_id: enContactId,
        channel_id: channelId,
        team_id: skillTeamId,
        category_id: techCatId,
        subject: 'API integration question',
        message: 'Need technical help',
      })
      .expect(201);
    expect((techTicketRes.body as ApiSuccess<TicketResponse>).data.assignee_id).toBe(agent2Id);

    // 5. Concurrent VI billing tickets when agent1 max_concurrent_tickets=1 -> 1 assigned to agent1, 1 queued!
    const [b1Res, b2Res] = await Promise.all([
      request(app.getHttpServer())
        .post('/api/v1/tickets')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          contact_id: viContactId,
          channel_id: channelId,
          team_id: skillTeamId,
          category_id: billCatId,
          subject: 'Hoan tien 1',
          message: 'Can ho tro hoa don 1',
        })
        .expect(201),
      request(app.getHttpServer())
        .post('/api/v1/tickets')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          contact_id: viContactId,
          channel_id: channelId,
          team_id: skillTeamId,
          category_id: billCatId,
          subject: 'Hoan tien 2',
          message: 'Can ho tro hoa don 2',
        })
        .expect(201),
    ]);

    const bTickets = [
      (b1Res.body as ApiSuccess<TicketResponse>).data,
      (b2Res.body as ApiSuccess<TicketResponse>).data,
    ];
    const bAssigned = bTickets.filter((t) => t.assignee_id === agent1Id);
    const bQueued = bTickets.filter((t) => t.assignee_id === null);
    expect(bAssigned).toHaveLength(1);
    expect(bQueued).toHaveLength(1);
    expect(bQueued[0]!.queued_at).not.toBeNull();
    expect((await userRepo.findById(agent1Id))?.openTicketCount).toBe(1);

    // 6. After fallback_after_minutes, QueueDrainerJob moves queued ticket to fallback team -> agent3!
    await drainerJob.runOnce(new Date(Date.now() + 10 * 60_000));
    const fbCheckRes = await request(app.getHttpServer())
      .get(`/api/v1/tickets/${bQueued[0]!.id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    const fbTicket = (fbCheckRes.body as ApiSuccess<TicketResponse>).data;
    expect(fbTicket.team_id).toBe(fbTeamId);
    expect(fbTicket.assignee_id).toBe(agent3Id);
  });
});
