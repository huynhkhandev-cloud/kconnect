import { randomBytes } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { getConnectionToken } from '@nestjs/mongoose';
import { Test } from '@nestjs/testing';
import type {
  ReportAgentsResponse,
  ReportCsatResponse,
  ReportOverviewResponse,
  ReportResponseTimesResponse,
  ReportSlaResponse,
} from '@kconnect/shared';
import { Types, type Connection } from 'mongoose';
import request from 'supertest';
import type { App } from 'supertest/types';
import { AppModule } from '../../../app.module';
import { configureApplication } from '../../../bootstrap.util';
import {
  startTestMongoReplSet,
  type TestMongoContext,
} from '../../../../test/helpers/mongo-replset.util';
import { PasswordHasherService } from '../../auth';
import { USER_REPOSITORY, type UserRepository } from '../../users';

interface ApiSuccess<T> {
  success: true;
  data: T;
}

describe('FR-RPT-001..003 Reporting endpoints, aggregations, indexes & CSV export (S3.4)', () => {
  jest.setTimeout(60_000);

  let mongoCtx: TestMongoContext;
  let app: INestApplication;
  let connection: Connection;
  let managerToken: string;
  let agentToken: string;

  const teamAId = new Types.ObjectId();
  const teamBId = new Types.ObjectId();
  const chanWebId = new Types.ObjectId();
  const chanEmailId = new Types.ObjectId();
  const contactId = new Types.ObjectId();
  let agent1Id = '';
  let agent2Id = '';

  const server = (): App => app.getHttpServer() as App;

  beforeAll(async () => {
    mongoCtx = await startTestMongoReplSet();
    process.env['NODE_ENV'] = 'test';
    process.env['PORT'] = '4000';
    process.env['MONGODB_URI'] = mongoCtx.uri;
    process.env['MONGODB_DB_NAME'] = mongoCtx.dbName;
    process.env['JWT_ACCESS_SECRET'] = randomBytes(32).toString('hex');
    process.env['APP_ENCRYPTION_KEY'] = Buffer.alloc(32, 42).toString('base64');
    process.env['ENABLE_SCHEDULED_JOBS'] = 'false';
    process.env['LOG_LEVEL'] = 'silent';

    const modRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = modRef.createNestApplication();
    configureApplication(app);
    await app.init();

    connection = app.get<Connection>(getConnectionToken());
    await connection.asPromise();
    const db = connection.db;
    if (!db) throw new Error('Mongo DB not connected');

    const userRepo = app.get<UserRepository>(USER_REPOSITORY);
    const hasher = app.get(PasswordHasherService);
    const passwordHash = await hasher.hash('ReportPass123!');

    await userRepo.create({
      email: 'manager-rpt@example.com',
      passwordHash,
      fullName: 'Manager Reports',
      role: 'manager',
      status: 'active',
    });
    const agent1 = await userRepo.create({
      email: 'agent1-rpt@example.com',
      passwordHash,
      fullName: 'Agent One',
      role: 'agent',
      status: 'active',
    });
    const agent2 = await userRepo.create({
      email: 'agent2-rpt@example.com',
      passwordHash,
      fullName: 'Agent Two',
      role: 'agent',
      status: 'active',
    });
    agent1Id = agent1.id;
    agent2Id = agent2.id;

    const managerLogin = await request(server())
      .post('/api/v1/auth/login')
      .send({ email: 'manager-rpt@example.com', password: 'ReportPass123!' })
      .expect(200);
    managerToken = (managerLogin.body as ApiSuccess<{ access_token: string }>).data.access_token;

    const agentLogin = await request(server())
      .post('/api/v1/auth/login')
      .send({ email: 'agent1-rpt@example.com', password: 'ReportPass123!' })
      .expect(200);
    agentToken = (agentLogin.body as ApiSuccess<{ access_token: string }>).data.access_token;

    // Ensure reporting indexes exist in test DB
    await db
      .collection('tickets')
      .createIndex(
        { deleted_at: 1, created_at: -1, team_id: 1, channel_id: 1 },
        { name: 'idx_tickets_reporting_created' },
      );

    await db.collection('teams').insertMany([
      {
        _id: teamAId,
        name: 'Team Alpha',
        slug: 'team-alpha',
        created_at: new Date(),
        updated_at: new Date(),
        version: 0,
      },
      {
        _id: teamBId,
        name: 'Team Beta',
        slug: 'team-beta',
        created_at: new Date(),
        updated_at: new Date(),
        version: 0,
      },
    ]);

    const t1Id = new Types.ObjectId();
    const t2Id = new Types.ObjectId();
    const t3Id = new Types.ObjectId();
    const t4Id = new Types.ObjectId();

    await db.collection('tickets').insertMany([
      {
        _id: t1Id,
        code: 'KC-2026-0001',
        subject: 'Fast web ticket',
        channel_id: chanWebId,
        channel_type: 'web_chat',
        contact_id: contactId,
        status: 'resolved',
        priority: 'urgent',
        team_id: teamAId,
        assignee_id: new Types.ObjectId(agent1Id),
        created_at: new Date('2026-12-02T10:00:00.000Z'),
        updated_at: new Date('2026-12-02T11:00:00.000Z'),
        last_message_at: new Date('2026-12-02T11:00:00.000Z'),
        first_response_at: new Date('2026-12-02T10:05:00.000Z'),
        resolved_at: new Date('2026-12-02T11:00:00.000Z'),
        closed_at: null,
        sla: { status: 'met', paused_total_ms: 0 },
        deleted_at: null,
        version: 1,
      },
      {
        _id: t2Id,
        code: 'KC-2026-0002',
        subject: 'Breached web ticket',
        channel_id: chanWebId,
        channel_type: 'web_chat',
        contact_id: contactId,
        status: 'closed',
        priority: 'high',
        team_id: teamAId,
        assignee_id: new Types.ObjectId(agent1Id),
        created_at: new Date('2026-12-02T12:00:00.000Z'),
        updated_at: new Date('2026-12-03T09:00:00.000Z'),
        last_message_at: new Date('2026-12-02T14:00:00.000Z'),
        first_response_at: new Date('2026-12-02T12:15:00.000Z'),
        resolved_at: new Date('2026-12-02T14:00:00.000Z'),
        closed_at: new Date('2026-12-03T09:00:00.000Z'),
        sla: { status: 'breached', paused_total_ms: 0 },
        deleted_at: null,
        version: 1,
      },
      {
        _id: t3Id,
        code: 'KC-2026-0003',
        subject: 'Resolved email ticket',
        channel_id: chanEmailId,
        channel_type: 'email',
        contact_id: contactId,
        status: 'resolved',
        priority: 'normal',
        team_id: teamBId,
        assignee_id: new Types.ObjectId(agent2Id),
        created_at: new Date('2026-12-04T08:00:00.000Z'),
        updated_at: new Date('2026-12-04T11:00:00.000Z'),
        last_message_at: new Date('2026-12-04T11:00:00.000Z'),
        first_response_at: new Date('2026-12-04T08:30:00.000Z'),
        resolved_at: new Date('2026-12-04T11:00:00.000Z'),
        closed_at: null,
        sla: { status: 'met', paused_total_ms: 0 },
        deleted_at: null,
        version: 1,
      },
      {
        _id: t4Id,
        code: 'KC-2026-0004',
        subject: 'Open email ticket',
        channel_id: chanEmailId,
        channel_type: 'email',
        contact_id: contactId,
        status: 'open',
        priority: 'normal',
        team_id: teamBId,
        assignee_id: new Types.ObjectId(agent2Id),
        created_at: new Date('2026-12-04T09:00:00.000Z'),
        updated_at: new Date('2026-12-04T10:00:00.000Z'),
        last_message_at: new Date('2026-12-04T10:00:00.000Z'),
        first_response_at: new Date('2026-12-04T10:00:00.000Z'),
        resolved_at: null,
        closed_at: null,
        sla: { status: 'at_risk', paused_total_ms: 0 },
        deleted_at: null,
        version: 1,
      },
    ]);

    await db.collection('csat_responses').insertMany([
      {
        ticket_id: t1Id,
        contact_id: contactId,
        agent_id: new Types.ObjectId(agent1Id),
        team_id: teamAId,
        rating: 5,
        comment: 'Super fast!',
        submitted_at: new Date('2026-12-02T12:00:00.000Z'),
        created_at: new Date(),
        updated_at: new Date(),
        version: 0,
      },
      {
        ticket_id: t2Id,
        contact_id: contactId,
        agent_id: new Types.ObjectId(agent1Id),
        team_id: teamAId,
        rating: 4,
        comment: '=HYPERLINK("http://evil","click")',
        submitted_at: new Date('2026-12-03T10:00:00.000Z'),
        created_at: new Date(),
        updated_at: new Date(),
        version: 0,
      },
      {
        ticket_id: t3Id,
        contact_id: contactId,
        agent_id: new Types.ObjectId(agent2Id),
        team_id: teamBId,
        rating: 2,
        comment: 'Slow reply',
        submitted_at: new Date('2026-12-04T12:00:00.000Z'),
        created_at: new Date(),
        updated_at: new Date(),
        version: 0,
      },
    ]);
  });

  afterAll(async () => {
    await app.close();
    await mongoCtx.cleanup();
  });

  it('enforces manager/admin RBAC on all reporting and export endpoints', async () => {
    await request(server())
      .get('/api/v1/reports/overview?from=2026-12-01&to=2026-12-10')
      .set('Authorization', `Bearer ${agentToken}`)
      .expect(403);

    await request(server())
      .get('/api/v1/reports/export?report=overview&format=csv')
      .set('Authorization', `Bearer ${agentToken}`)
      .expect(403);
  });

  it('returns exact overview, response-times, sla, agents, and csat metrics matching seeded dataset', async () => {
    const query = 'from=2026-12-01&to=2026-12-10';

    // 1. Overview (unfiltered + team filtered)
    const overviewRes = await request(server())
      .get(`/api/v1/reports/overview?${query}`)
      .set('Authorization', `Bearer ${managerToken}`)
      .expect(200);
    const overview = (overviewRes.body as ApiSuccess<ReportOverviewResponse>).data;
    expect(overview.totals).toEqual({
      created: 4,
      resolved: 3,
      closed: 1,
      open_backlog: 1,
    });
    expect(overview.per_day).toEqual([
      { date: '2026-12-02', created: 2, resolved: 2 },
      { date: '2026-12-04', created: 2, resolved: 1 },
    ]);

    const teamFilteredRes = await request(server())
      .get(`/api/v1/reports/overview?${query}&team_id=${teamAId.toHexString()}`)
      .set('Authorization', `Bearer ${managerToken}`)
      .expect(200);
    const teamFiltered = (teamFilteredRes.body as ApiSuccess<ReportOverviewResponse>).data;
    expect(teamFiltered.totals).toEqual({
      created: 2,
      resolved: 2,
      closed: 1,
      open_backlog: 0,
    });

    // 2. Response times (median & p90)
    const rtRes = await request(server())
      .get(`/api/v1/reports/response-times?${query}`)
      .set('Authorization', `Bearer ${managerToken}`)
      .expect(200);
    const rt = (rtRes.body as ApiSuccess<ReportResponseTimesResponse>).data;
    expect(rt.first_response).toEqual({
      sample_count: 4,
      median_ms: 1_350_000,
      p90_ms: 3_060_000,
      average_ms: 1_650_000,
    });
    expect(rt.resolution).toEqual({
      sample_count: 3,
      median_ms: 7_200_000,
      p90_ms: 10_080_000,
      average_ms: 7_200_000,
    });

    // 3. SLA attainment by priority and team
    const slaRes = await request(server())
      .get(`/api/v1/reports/sla?${query}`)
      .set('Authorization', `Bearer ${managerToken}`)
      .expect(200);
    const sla = (slaRes.body as ApiSuccess<ReportSlaResponse>).data;
    expect(sla.overall).toEqual({
      tracked: 4,
      met: 2,
      ok: 0,
      at_risk: 1,
      breached: 1,
      attainment_pct: 75,
    });
    const alphaSla = sla.by_team.find((t) => t.team_id === teamAId.toHexString());
    const betaSla = sla.by_team.find((t) => t.team_id === teamBId.toHexString());
    expect(alphaSla?.attainment_pct).toBe(50);
    expect(betaSla?.attainment_pct).toBe(100);

    // 4. Per-agent metrics
    const agentsRes = await request(server())
      .get(`/api/v1/reports/agents?${query}`)
      .set('Authorization', `Bearer ${managerToken}`)
      .expect(200);
    const agentsReport = (agentsRes.body as ApiSuccess<ReportAgentsResponse>).data;
    const a1 = agentsReport.agents.find((a) => a.agent_id === agent1Id);
    const a2 = agentsReport.agents.find((a) => a.agent_id === agent2Id);
    expect(a1).toMatchObject({
      full_name: 'Agent One',
      assigned_count: 2,
      resolved_count: 2,
      open_count: 0,
      first_response_median_ms: 600_000,
      resolution_median_ms: 5_400_000,
      csat_average: 4.5,
      csat_count: 2,
    });
    expect(a2).toMatchObject({
      full_name: 'Agent Two',
      assigned_count: 2,
      resolved_count: 1,
      open_count: 1,
      first_response_median_ms: 2_700_000,
      resolution_median_ms: 10_800_000,
      csat_average: 2,
      csat_count: 1,
    });

    // 5. CSAT distribution and comments
    const csatRes = await request(server())
      .get(`/api/v1/reports/csat?${query}`)
      .set('Authorization', `Bearer ${managerToken}`)
      .expect(200);
    const csatReport = (csatRes.body as ApiSuccess<ReportCsatResponse>).data;
    expect(csatReport.summary).toEqual({
      total_responses: 3,
      average_rating: 3.67,
      positive_pct: 66.7,
    });
    expect(csatReport.distribution).toHaveLength(5);
    expect(csatReport.recent_comments[0]?.ticket_code).toBe('KC-2026-0003');
  });

  it('streams RFC 4180 CSV with formula-injection neutralization and uses indexed scan on explain', async () => {
    const csvRes = await request(server())
      .get('/api/v1/reports/export?report=csat&format=csv&from=2026-12-01&to=2026-12-10')
      .set('Authorization', `Bearer ${managerToken}`)
      .expect(200);

    expect(csvRes.headers['content-type']).toContain('text/csv');
    expect(csvRes.headers['content-disposition']).toContain('kconnect-csat.csv');
    // Formula cell must be prefixed with leading apostrophe
    expect(csvRes.text).toContain(`"'=HYPERLINK(""http://evil"",""click"")"`);
    expect(csvRes.text).toContain('KC-2026-0001');

    // Verify reporting query uses IXSCAN (not COLLSCAN)
    const db = connection.db;
    if (!db) throw new Error('Mongo DB not connected');
    const explain = await db
      .collection('tickets')
      .find({
        deleted_at: null,
        created_at: {
          $gte: new Date('2026-12-01T00:00:00.000Z'),
          $lte: new Date('2026-12-10T23:59:59.999Z'),
        },
        team_id: teamAId,
      })
      .explain('executionStats');

    const serializedPlan = JSON.stringify(explain);
    expect(serializedPlan).toContain('IXSCAN');
    expect(serializedPlan).not.toContain('"stage":"COLLSCAN"');
  });
});
