import { randomBytes } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { Test } from '@nestjs/testing';
import type {
  AuthTokensResponse,
  ChannelResponse,
  ContactResponse,
  NotificationResponse,
  SlaPolicyResponse,
  TeamResponse,
  TicketResponse,
} from '@kconnect/shared';
import request from 'supertest';
import type { App } from 'supertest/types';
import { AppModule } from '../../../app.module';
import { configureApplication } from '../../../bootstrap.util';
import {
  DOMAIN_EVENTS,
  type SlaStatusTransitionEvent,
} from '../../../common/events/domain-events.constants';
import { MAIL_PORT, type MailPort } from '../../../common/mail/mail.port';
import {
  startTestMongoReplSet,
  type TestMongoContext,
} from '../../../../test/helpers/mongo-replset.util';
import { PasswordHasherService } from '../../auth';
import { TICKET_REPOSITORY, TicketsService, type TicketRepository } from '../../tickets';
import { USER_REPOSITORY, type UserRepository } from '../../users';
import { SlaEvaluatorJob } from '../application/sla-evaluator.job';

interface ApiSuccess<T> {
  success: true;
  data: T;
  error: null;
  meta: { request_id: string };
}

describe('S2.6 SLA policies, pause/resume, priority recalculation, evaluator job & alerts suite', () => {
  jest.setTimeout(60_000);

  let mongo: TestMongoContext;
  let app: INestApplication<App>;
  let restoreEnv: () => void;
  let ticketRepo: TicketRepository;
  let ticketsService: TicketsService;
  let slaJob: SlaEvaluatorJob;
  let events: EventEmitter2;

  let adminToken: string;
  let managerToken: string;
  let agentToken: string;
  let agentId: string;
  let teamId: string;
  let channelId: string;
  let contactId: string;

  let ipSeq = 1;
  const nextIp = (): string => `10.56.0.${ipSeq++}`;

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

    ticketRepo = app.get<TicketRepository>(TICKET_REPOSITORY);
    ticketsService = app.get(TicketsService);
    slaJob = app.get(SlaEvaluatorJob);
    events = app.get(EventEmitter2);

    const userRepo = app.get<UserRepository>(USER_REPOSITORY);
    const hasher = app.get(PasswordHasherService);
    const pw = await hasher.hash('SlaPass#2026!');

    const admin = await userRepo.create({
      email: 'admin@sla.test',
      passwordHash: pw,
      fullName: 'SLA Admin',
      role: 'admin',
      status: 'active',
    });
    const manager = await userRepo.create({
      email: 'manager@sla.test',
      passwordHash: pw,
      fullName: 'SLA Manager',
      role: 'manager',
      status: 'active',
    });
    const agent = await userRepo.create({
      email: 'agent@sla.test',
      passwordHash: pw,
      fullName: 'SLA Agent',
      role: 'agent',
      status: 'active',
    });
    agentId = agent.id;

    adminToken = await loginAs(admin.email, 'SlaPass#2026!');
    managerToken = await loginAs(manager.email, 'SlaPass#2026!');
    agentToken = await loginAs(agent.email, 'SlaPass#2026!');

    const teamRes = await request(app.getHttpServer())
      .post('/api/v1/teams')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ name: 'SLA Support Team', assignment_strategy: 'manual' })
      .expect(201);
    teamId = (teamRes.body as ApiSuccess<TeamResponse>).data.id;

    await request(app.getHttpServer())
      .put(`/api/v1/teams/${teamId}/members`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ members: [{ user_id: agentId, role: 'member' }] })
      .expect(200);

    const chRes = await request(app.getHttpServer())
      .post('/api/v1/channels')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        name: 'SLA Chat',
        type: 'web_chat',
        allowed_origins: ['https://sla.example.com'],
        default_team_id: teamId,
      })
      .expect(201);
    channelId = (chRes.body as ApiSuccess<ChannelResponse>).data.id;

    const ctRes = await request(app.getHttpServer())
      .post('/api/v1/contacts')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ name: 'SLA Customer', email: 'customer@sla.test' })
      .expect(201);
    contactId = (ctRes.body as ApiSuccess<ContactResponse>).data.id;
  });

  afterAll(async () => {
    await app.close();
    await mongo.cleanup();
    restoreEnv();
  });

  it('T2.6.1, T-SLA-02, T-SLA-03, T-SLA-04: enforces SLA CRUD RBAC, priority recalc, pending pause/resume, idempotent ticks & notifications', async () => {
    // Agent denied reading/creating SLA policies
    await request(app.getHttpServer())
      .get('/api/v1/sla-policies')
      .set('Authorization', `Bearer ${agentToken}`)
      .expect(403);

    // Admin creates 24/7 default SLA policy
    const policyRes = await request(app.getHttpServer())
      .post('/api/v1/sla-policies')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        name: 'Default 24/7 SLA',
        is_default: true,
        business_hours_only: false,
        at_risk_threshold_percent: 80,
        pause_on_statuses: ['pending'],
        targets: {
          low: { first_response_minutes: 240, resolution_minutes: 1440 },
          normal: { first_response_minutes: 60, resolution_minutes: 480 },
          high: { first_response_minutes: 30, resolution_minutes: 180 },
          urgent: { first_response_minutes: 10, resolution_minutes: 60 },
        },
      })
      .expect(201);
    const policy = (policyRes.body as ApiSuccess<SlaPolicyResponse>).data;

    // Manager can read SLA policies
    const listRes = await request(app.getHttpServer())
      .get('/api/v1/sla-policies')
      .set('Authorization', `Bearer ${managerToken}`)
      .expect(200);
    expect(
      (listRes.body as ApiSuccess<SlaPolicyResponse[]>).data.some((p) => p.id === policy.id),
    ).toBe(true);

    // Create visitor ticket (first_response_at = null) and assign to agent -> gets SLA policy automatically
    const createdVisitor = await ticketsService.createTicketForVisitor({
      contactId,
      channelId,
      priority: 'normal',
      subject: 'SLA test ticket',
      message: 'Testing SLA timers',
    });
    await request(app.getHttpServer())
      .post(`/api/v1/tickets/${createdVisitor.ticket.id}/assign`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ assignee_id: agentId })
      .expect(200);

    const fetchedRes = await request(app.getHttpServer())
      .get(`/api/v1/tickets/${createdVisitor.ticket.id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    const ticket = (fetchedRes.body as ApiSuccess<TicketResponse>).data;
    expect(ticket.sla.policy_id).toBe(policy.id);
    expect(ticket.sla.status).toBe('ok');
    expect(ticket.sla.first_response_due_at).not.toBeNull();

    const createdMs = new Date(ticket.created_at).getTime();
    const initialFrDueMs = new Date(ticket.sla.first_response_due_at!).getTime();
    expect(Math.round((initialFrDueMs - createdMs) / 60_000)).toBe(60);

    // T-SLA-03: raise priority mid-flight normal -> urgent -> due recomputed from created_at to 10 min!
    const afterPriorityRes = await request(app.getHttpServer())
      .patch(`/api/v1/tickets/${ticket.id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ priority: 'urgent' })
      .expect(200);
    const afterPriority = (afterPriorityRes.body as ApiSuccess<TicketResponse>).data;
    const urgentFrDueMs = new Date(afterPriority.sla.first_response_due_at!).getTime();
    expect(Math.round((urgentFrDueMs - createdMs) / 60_000)).toBe(10);

    // T-SLA-02: set status = pending, backdate paused_at by 2 hours, then resume -> paused_total_ms ≈ 2h & due shifted!
    await request(app.getHttpServer())
      .post(`/api/v1/tickets/${ticket.id}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'pending' })
      .expect(200);

    const pendingEntity = await ticketRepo.findById(ticket.id);
    expect(pendingEntity?.sla.pausedAt).not.toBeNull();
    await ticketRepo.updateSlaState(ticket.id, {
      ...pendingEntity!.sla,
      pausedAt: new Date(Date.now() - 2 * 60 * 60_000),
    });

    const afterResumeRes = await request(app.getHttpServer())
      .post(`/api/v1/tickets/${ticket.id}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'open' })
      .expect(200);
    const afterResume = (afterResumeRes.body as ApiSuccess<TicketResponse>).data;
    expect(afterResume.sla.paused_at).toBeNull();
    expect(afterResume.sla.paused_total_ms).toBeGreaterThanOrEqual(2 * 60 * 60_000 - 5_000);
    const shiftedFrDueMs = new Date(afterResume.sla.first_response_due_at!).getTime();
    expect(shiftedFrDueMs).toBeGreaterThan(urgentFrDueMs + 115 * 60_000);

    // T-SLA-04: Run evaluator job TWICE at at_risk instant -> sla.at_risk emitted ONCE!
    const atRiskEvents: SlaStatusTransitionEvent[] = [];
    const breachedEvents: SlaStatusTransitionEvent[] = [];
    const onRisk = (e: SlaStatusTransitionEvent) => atRiskEvents.push(e);
    const onBreach = (e: SlaStatusTransitionEvent) => breachedEvents.push(e);
    events.on(DOMAIN_EVENTS.SLA_AT_RISK, onRisk);
    events.on(DOMAIN_EVENTS.SLA_BREACHED, onBreach);

    const atRiskTick = new Date(shiftedFrDueMs - 60_000); // 1 min before due (past 80% of 10m)
    const tick1 = await slaJob.runOnce(atRiskTick);
    const tick2 = await slaJob.runOnce(atRiskTick);
    expect(tick1.atRiskCount).toBe(1);
    expect(tick2.atRiskCount).toBe(0);
    expect(atRiskEvents.filter((e) => e.ticketId === ticket.id)).toHaveLength(1);

    // Run evaluator job TWICE past due_at -> sla.breached emitted ONCE + notifications created!
    const breachTick = new Date(shiftedFrDueMs + 60_000);
    const b1 = await slaJob.runOnce(breachTick);
    const b2 = await slaJob.runOnce(breachTick);
    expect(b1.breachedCount).toBe(1);
    expect(b2.breachedCount).toBe(0);
    expect(breachedEvents.filter((e) => e.ticketId === ticket.id)).toHaveLength(1);

    events.off(DOMAIN_EVENTS.SLA_AT_RISK, onRisk);
    events.off(DOMAIN_EVENTS.SLA_BREACHED, onBreach);

    // Wait a brief tick for async notification listener & verify manager received sla_breached notification
    await new Promise((r) => setTimeout(r, 100));
    const notifRes = await request(app.getHttpServer())
      .get('/api/v1/notifications')
      .set('Authorization', `Bearer ${managerToken}`)
      .expect(200);
    const notifs = (notifRes.body as ApiSuccess<NotificationResponse[]>).data;
    expect(notifs.some((n) => n.type === 'sla_breached' && n.ticket_id === ticket.id)).toBe(true);
  });
});
