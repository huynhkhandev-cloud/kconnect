import { randomBytes } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { Test } from '@nestjs/testing';
import type {
  AutomationRuleResponse,
  AutomationRunResponse,
  AutomationTemplateResponse,
  AutomationTestResponse,
  CategoryResponse,
  ChannelResponse,
  TagResponse,
  TeamResponse,
  TicketActivityResponse,
  TicketMessageResponse,
  TicketResponse,
} from '@kconnect/shared';
import request from 'supertest';
import type { App } from 'supertest/types';
import { AppModule } from '../../../app.module';
import { configureApplication } from '../../../bootstrap.util';
import { DOMAIN_EVENTS } from '../../../common/events/domain-events.constants';
import { MAIL_PORT, type MailPort } from '../../../common/mail/mail.port';
import {
  startTestMongoReplSet,
  type TestMongoContext,
} from '../../../../test/helpers/mongo-replset.util';
import { PasswordHasherService } from '../../auth';
import { TICKET_REPOSITORY, TicketsService, type TicketRepository } from '../../tickets';
import { USER_REPOSITORY, type UserRepository } from '../../users';
import { TicketIdleJob } from '../application/ticket-idle.job';
import {
  AUTOMATION_RUN_REPOSITORY,
  type AutomationRunRepository,
} from '../domain/automation-rule.repository';

interface ApiSuccess<T> {
  success: true;
  data: T;
}

describe('FR-AUT-001..004,006 & T-AUT-01/02 Automation rule engine (integration)', () => {
  jest.setTimeout(60_000);

  let mongoCtx: TestMongoContext;
  let app: INestApplication;
  let adminToken: string;
  let channelId: string;
  let contactId: string;
  let billingTeamId: string;
  let billingCategoryId: string;
  let refundTagId: string;
  let ticketsService: TicketsService;
  let ticketRepo: TicketRepository;
  let runRepo: AutomationRunRepository;
  let idleJob: TicketIdleJob;

  const server = (): App => app.getHttpServer() as App;

  beforeAll(async () => {
    mongoCtx = await startTestMongoReplSet();
    process.env['NODE_ENV'] = 'test';
    process.env['PORT'] = '4000';
    process.env['MONGODB_URI'] = mongoCtx.uri;
    process.env['MONGODB_DB_NAME'] = mongoCtx.dbName;
    process.env['JWT_ACCESS_SECRET'] = randomBytes(32).toString('hex');
    process.env['APP_ENCRYPTION_KEY'] = Buffer.alloc(32, 31).toString('base64');
    process.env['ENABLE_SCHEDULED_JOBS'] = 'false';
    process.env['LOG_LEVEL'] = 'silent';

    const fakeMail: MailPort = { send: () => Promise.resolve() };

    const modRef = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(MAIL_PORT)
      .useValue(fakeMail)
      .compile();

    app = modRef.createNestApplication();
    configureApplication(app);
    await app.init();

    ticketsService = app.get(TicketsService);
    ticketRepo = app.get<TicketRepository>(TICKET_REPOSITORY);
    runRepo = app.get<AutomationRunRepository>(AUTOMATION_RUN_REPOSITORY);
    idleJob = app.get(TicketIdleJob);

    const hasher = app.get(PasswordHasherService);
    const userRepo = app.get<UserRepository>(USER_REPOSITORY);
    const passwordHash = await hasher.hash('StrongAutoPass#2026');

    await userRepo.create({
      email: 'admin-auto@kconnect.test',
      fullName: 'Automation Admin',
      role: 'admin',
      status: 'active',
      passwordHash,
    });

    const loginRes = await request(server())
      .post('/api/v1/auth/login')
      .send({ email: 'admin-auto@kconnect.test', password: 'StrongAutoPass#2026' })
      .expect(200);
    adminToken = (loginRes.body as ApiSuccess<{ access_token: string }>).data.access_token;

    // Seed team, category, tag, channel, and contact
    const teamRes = await request(server())
      .post('/api/v1/teams')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ name: 'Billing Automation Team' })
      .expect(201);
    billingTeamId = (teamRes.body as ApiSuccess<TeamResponse>).data.id;

    const catRes = await request(server())
      .post('/api/v1/categories')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ name: 'Refunds', default_team_id: billingTeamId })
      .expect(201);
    billingCategoryId = (catRes.body as ApiSuccess<CategoryResponse>).data.id;

    const tagRes = await request(server())
      .post('/api/v1/tags')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ name: 'Refund', color: '#dc2626' })
      .expect(201);
    refundTagId = (tagRes.body as ApiSuccess<TagResponse>).data.id;

    const chRes = await request(server())
      .post('/api/v1/channels')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        name: 'Auto Chat',
        allowed_origins: ['https://auto.example.com'],
      })
      .expect(201);
    const ch = (chRes.body as ApiSuccess<ChannelResponse>).data;
    channelId = ch.id;

    const sessRes = await request(server())
      .post('/api/v1/widget/sessions')
      .set('Origin', 'https://auto.example.com')
      .send({ channel_token: ch.public_token, visitor_id: 'vis-auto-0001' })
      .expect(200);
    contactId = (sessRes.body as ApiSuccess<{ contact: { id: string } }>).data.contact.id;
  });

  afterAll(async () => {
    await app?.close();
    await mongoCtx?.cleanup();
  });

  it('T3.1.4 & T3.1.5: lists templates, classifies on ticket.created BEFORE routing, sets actor=automation, and supports dry-run test', async () => {
    const tplRes = await request(server())
      .get('/api/v1/automation-rules/templates')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    const templates = (tplRes.body as ApiSuccess<AutomationTemplateResponse[]>).data;
    expect(templates.length).toBeGreaterThanOrEqual(6);

    // Unsafe ReDoS regex rejected
    await request(server())
      .post('/api/v1/automation-rules')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        name: 'Unsafe regex rule',
        trigger: 'ticket.created',
        conditions: {
          match: 'all',
          items: [{ field: 'message.content', operator: 'matches', value: '(a+)+' }],
        },
        actions: [{ type: 'add_note', params: { content: 'hi' } }],
      })
      .expect(400);

    // Create classification rule: keyword "refund" -> set category=Refunds, priority=high, add_tag, add_note
    const ruleRes = await request(server())
      .post('/api/v1/automation-rules')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        name: 'Refund keyword classifier',
        trigger: 'ticket.created',
        conditions: {
          match: 'any',
          items: [{ field: 'message.content', operator: 'matches', value: 'refund|chargeback' }],
        },
        actions: [
          { type: 'set_field', params: { field: 'category_id', value: billingCategoryId } },
          { type: 'set_field', params: { field: 'priority', value: 'high' } },
          { type: 'add_tag', params: { tag_id: refundTagId } },
          { type: 'add_note', params: { content: 'Classified by automation rule' } },
        ],
      })
      .expect(201);
    const rule = (ruleRes.body as ApiSuccess<AutomationRuleResponse>).data;

    // Create visitor ticket mentioning "refund" -> automation runs BEFORE routing!
    const created = await ticketsService.createTicketForVisitor({
      contactId,
      channelId,
      message: 'Please issue a refund for my order',
    });

    // Ticket must have category, priority, tag from automation AND team from category default via routing!
    expect(created.ticket.categoryId).toBe(billingCategoryId);
    expect(created.ticket.priority).toBe('high');
    expect(created.ticket.tagIds).toContain(refundTagId);
    expect(created.ticket.teamId).toBe(billingTeamId);

    // Internal note added by automation
    const msgsRes = await request(server())
      .get(`/api/v1/tickets/${created.ticket.id}/messages?include_internal=true`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    const msgs = (msgsRes.body as ApiSuccess<TicketMessageResponse[]>).data;
    expect(msgs.some((m) => m.is_internal && m.content === 'Classified by automation rule')).toBe(
      true,
    );

    // Activities carry actor_type: 'automation'
    const acts = await ticketRepo.listActivities(created.ticket.id);
    expect(acts.some((a) => a.actorType === 'automation' && a.actorId === rule.id)).toBe(true);

    // Run log recorded
    const runsRes = await request(server())
      .get(`/api/v1/automation-rules/${rule.id}/runs`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    const runs = (runsRes.body as ApiSuccess<AutomationRunResponse[]>).data;
    expect(runs).toHaveLength(1);
    expect(runs[0]?.status).toBe('success');
    expect(runs[0]?.actions_result).toHaveLength(4);

    // Dry-run test endpoint does not create side effects
    const testRes = await request(server())
      .post(`/api/v1/automation-rules/${rule.id}/test`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ ticket_id: created.ticket.id })
      .expect(200);
    const dryRun = (testRes.body as ApiSuccess<AutomationTestResponse>).data;
    expect(dryRun.matched).toBe(true);
    expect(dryRun.planned_actions).toHaveLength(4);

    // Clean up rule so it doesn't affect later tests
    await request(server())
      .delete(`/api/v1/automation-rules/${rule.id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
  });

  it('T-AUT-01: halts mutual-trigger rule loop at max depth 5 without infinite recursion', async () => {
    // Allow > 10 runs per ticket so depth limit (5) is the exact guard tested
    await request(server())
      .put('/api/v1/app-settings/automation.max_runs_per_ticket')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ value: 50 })
      .expect(200);

    // Rule A: when priority becomes high -> set priority urgent
    const ruleARes = await request(server())
      .post('/api/v1/automation-rules')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        name: 'Loop A high->urgent',
        trigger: 'ticket.priority_changed',
        conditions: {
          match: 'all',
          items: [{ field: 'event.to', operator: 'eq', value: 'high' }],
        },
        actions: [{ type: 'set_field', params: { field: 'priority', value: 'urgent' } }],
      })
      .expect(201);
    const ruleA = (ruleARes.body as ApiSuccess<AutomationRuleResponse>).data;

    // Rule B: when priority becomes urgent -> set priority high
    const ruleBRes = await request(server())
      .post('/api/v1/automation-rules')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        name: 'Loop B urgent->high',
        trigger: 'ticket.priority_changed',
        conditions: {
          match: 'all',
          items: [{ field: 'event.to', operator: 'eq', value: 'urgent' }],
        },
        actions: [{ type: 'set_field', params: { field: 'priority', value: 'high' } }],
      })
      .expect(201);
    const ruleB = (ruleBRes.body as ApiSuccess<AutomationRuleResponse>).data;

    // Create fresh ticket and bump priority to high
    const created = await ticketsService.createTicketForVisitor({
      contactId,
      channelId,
      message: 'Loop protection test ticket',
    });

    await request(server())
      .patch(`/api/v1/tickets/${created.ticket.id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ priority: 'high' })
      .expect(200);

    const ticketRuns = await runRepo.listByTicket(created.ticket.id, 50);
    // Depth 0, 1, 2, 3, 4 execute -> depth 5 halts! Exactly 5 runs!
    expect(ticketRuns.length).toBe(5);
    expect(Math.max(...ticketRuns.map((r) => r.depth))).toBe(4);

    // Clean up rules
    await request(server())
      .delete(`/api/v1/automation-rules/${ruleA.id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    await request(server())
      .delete(`/api/v1/automation-rules/${ruleB.id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
  });

  it('T-AUT-02: respects on_error=continue vs on_error=stop and logs failures in automation_runs', async () => {
    // Rule with on_error='continue': close_ticket fails on a brand-new ticket, add_note STILL runs
    const continueRuleRes = await request(server())
      .post('/api/v1/automation-rules')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        name: 'Continue on error test',
        trigger: 'ticket.created',
        conditions: {
          match: 'all',
          items: [{ field: 'message.content', operator: 'contains', value: 'continue-case' }],
        },
        actions: [
          { type: 'close_ticket', params: {}, on_error: 'continue' },
          {
            type: 'add_note',
            params: { content: 'Ran after failed close_ticket' },
            on_error: 'continue',
          },
        ],
      })
      .expect(201);
    const continueRule = (continueRuleRes.body as ApiSuccess<AutomationRuleResponse>).data;

    // Rule with on_error='stop': close_ticket fails on a brand-new ticket, add_note is SKIPPED
    const stopRuleRes = await request(server())
      .post('/api/v1/automation-rules')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        name: 'Stop on error test',
        trigger: 'ticket.created',
        conditions: {
          match: 'all',
          items: [{ field: 'message.content', operator: 'contains', value: 'stop-case' }],
        },
        actions: [
          { type: 'close_ticket', params: {}, on_error: 'stop' },
          { type: 'add_note', params: { content: 'Must be skipped' }, on_error: 'continue' },
        ],
      })
      .expect(201);
    const stopRule = (stopRuleRes.body as ApiSuccess<AutomationRuleResponse>).data;

    // Trigger continue-case
    const tContinue = await ticketsService.createTicketForVisitor({
      contactId,
      channelId,
      message: 'Testing continue-case behavior',
    });
    const continueRuns = await runRepo.listByTicket(tContinue.ticket.id, 10);
    expect(continueRuns).toHaveLength(1);
    expect(continueRuns[0]?.status).toBe('partial');
    expect(continueRuns[0]?.actionsResult[0]?.status).toBe('failed');
    expect(continueRuns[0]?.actionsResult[1]?.status).toBe('ok');

    // Trigger stop-case
    const tStop = await ticketsService.createTicketForVisitor({
      contactId,
      channelId,
      message: 'Testing stop-case behavior',
    });
    const stopRuns = await runRepo.listByTicket(tStop.ticket.id, 10);
    expect(stopRuns).toHaveLength(1);
    expect(stopRuns[0]?.status).toBe('failed');
    expect(stopRuns[0]?.actionsResult[0]?.status).toBe('failed');
    expect(stopRuns[0]?.actionsResult[1]?.status).toBe('skipped');

    // Clean up
    await request(server())
      .delete(`/api/v1/automation-rules/${continueRule.id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    await request(server())
      .delete(`/api/v1/automation-rules/${stopRule.id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
  });

  it('auto-closes idle resolved tickets via TicketIdleJob', async () => {
    const idleRuleRes = await request(server())
      .post('/api/v1/automation-rules')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        name: 'Auto-close resolved after 1m',
        trigger: 'ticket.idle',
        idle_minutes: 1,
        conditions: {
          match: 'all',
          items: [{ field: 'ticket.status', operator: 'eq', value: 'resolved' }],
        },
        actions: [{ type: 'close_ticket', params: { reason: 'Auto-closed' } }],
      })
      .expect(201);
    const idleRule = (idleRuleRes.body as ApiSuccess<AutomationRuleResponse>).data;

    const created = await ticketsService.createTicketForVisitor({
      contactId,
      channelId,
      message: 'Resolve then idle auto-close',
    });

    // Move new -> open -> resolved
    await request(server())
      .post(`/api/v1/tickets/${created.ticket.id}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'open' })
      .expect(200);
    await request(server())
      .post(`/api/v1/tickets/${created.ticket.id}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'resolved' })
      .expect(200);

    // Run idle job with synthetic future clock (+5 minutes)
    const futureNow = new Date(Date.now() + 5 * 60_000);
    const report = await idleJob.runOnce(futureNow);
    expect(report.triggered).toBeGreaterThanOrEqual(1);

    const after = await request(server())
      .get(`/api/v1/tickets/${created.ticket.id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect((after.body as ApiSuccess<TicketResponse>).data.status).toBe('closed');

    await request(server())
      .delete(`/api/v1/automation-rules/${idleRule.id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
  });

  it('S4.3 / FR-RTE-010: SLA escalation templates bump priority, notify managers & watchers, and record escalation history in ticket timeline', async () => {
    const templatesRes = await request(server())
      .get('/api/v1/automation-rules/templates')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    const templates = (templatesRes.body as ApiSuccess<AutomationTemplateResponse[]>).data;
    const l1Template = templates.find((t) => t.key === 'sla_at_risk_escalation');
    expect(l1Template).toBeDefined();

    // Enable the L1 SLA at-risk escalation template
    const ruleRes = await request(server())
      .post('/api/v1/automation-rules')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        name: l1Template!.name,
        description: l1Template!.description,
        trigger: l1Template!.trigger,
        conditions: l1Template!.conditions,
        actions: l1Template!.actions,
      })
      .expect(201);
    const escRule = (ruleRes.body as ApiSuccess<AutomationRuleResponse>).data;

    const created = await ticketsService.createTicketForVisitor({
      contactId,
      channelId,
      message: 'Waiting for SLA escalation test',
    });

    // Emit sla.at_risk domain event
    const emitter = app.get(EventEmitter2);
    await emitter.emitAsync(DOMAIN_EVENTS.SLA_AT_RISK, {
      ticketId: created.ticket.id,
      ticketCode: created.ticket.code,
      policyId: null,
      target: 'first_response',
      dueAt: new Date(Date.now() + 60_000),
      teamId: created.ticket.teamId,
      assigneeId: created.ticket.assigneeId,
    });

    // Priority bumped from normal -> high
    const afterRes = await request(server())
      .get(`/api/v1/tickets/${created.ticket.id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect((afterRes.body as ApiSuccess<TicketResponse>).data.priority).toBe('high');

    // Ticket timeline contains 'escalated' activity with level 1 and reason
    const actRes = await request(server())
      .get(`/api/v1/tickets/${created.ticket.id}/activities`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    const activities = (actRes.body as ApiSuccess<TicketActivityResponse[]>).data;
    const escActivity = activities.find((a) => a.type === 'escalated');
    expect(escActivity).toBeDefined();
    expect(escActivity?.payload).toMatchObject({
      level: 1,
      previous_priority: 'normal',
      new_priority: 'high',
    });

    await request(server())
      .delete(`/api/v1/automation-rules/${escRule.id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
  });
});
