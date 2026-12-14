import { randomBytes } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { Test } from '@nestjs/testing';
import type {
  AuthTokensResponse,
  TeamMemberResponse,
  TeamResponse,
  TeamStatsResponse,
  UserResponse,
} from '@kconnect/shared';
import request from 'supertest';
import type { App } from 'supertest/types';
import { AppModule } from '../../../app.module';
import { configureApplication } from '../../../bootstrap.util';
import {
  DOMAIN_EVENTS,
  type UserPresenceChangedEvent,
} from '../../../common/events/domain-events.constants';
import { MAIL_PORT, type MailPort } from '../../../common/mail/mail.port';
import {
  startTestMongoReplSet,
  type TestMongoContext,
} from '../../../../test/helpers/mongo-replset.util';
import { PasswordHasherService } from '../../auth';
import { USER_REPOSITORY, type UserRepository } from '../../users';
import {
  TEAM_OPEN_TICKETS_CHECKER,
  type TeamOpenTicketsChecker,
} from '../domain/team-open-tickets.port';

interface ApiSuccess<T, M = { request_id: string }> {
  success: true;
  data: T;
  error: null;
  meta: M;
}

interface ApiFailure {
  success: false;
  data: null;
  error: {
    code: string;
    message: string;
  };
}

describe('FR-USR-001..004 & T0.7.1..T0.7.5 Users, Teams, Presence & HTTP RBAC suite', () => {
  jest.setTimeout(60_000);

  let mongo: TestMongoContext;
  let app: INestApplication<App>;
  let restoreEnv: () => void;
  let userRepo: UserRepository;
  let hasher: PasswordHasherService;
  let eventEmitter: EventEmitter2;

  const openTicketCountByTeam = new Map<string, number>();
  const reassignedCalls: Array<{ from: string; to: string }> = [];

  let adminToken: string;
  let managerToken: string;
  let leadToken: string;
  let agentToken: string;
  let adminId: string;
  let leadId: string;
  let agentId: string;
  let teamAlphaId: string;
  let teamBetaId: string;

  let ipCounter = 1;
  const nextIp = (): string => `10.20.0.${ipCounter++}`;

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

    const fakeMail: MailPort = { send: () => Promise.resolve() };
    const fakeTicketChecker: TeamOpenTicketsChecker = {
      countOpenTicketsForTeam: (teamId) => Promise.resolve(openTicketCountByTeam.get(teamId) ?? 0),
      reassignOpenTickets: (from, to) => {
        reassignedCalls.push({ from, to });
        const count = openTicketCountByTeam.get(from) ?? 0;
        openTicketCountByTeam.set(from, 0);
        openTicketCountByTeam.set(to, (openTicketCountByTeam.get(to) ?? 0) + count);
        return Promise.resolve(count);
      },
    };

    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(MAIL_PORT)
      .useValue(fakeMail)
      .overrideProvider(TEAM_OPEN_TICKETS_CHECKER)
      .useValue(fakeTicketChecker)
      .compile();

    app = moduleRef.createNestApplication({ bodyParser: false });
    configureApplication(app);
    await app.init();

    userRepo = app.get<UserRepository>(USER_REPOSITORY);
    hasher = app.get(PasswordHasherService);
    eventEmitter = app.get(EventEmitter2);

    const passwordHash = await hasher.hash('StandardPass#2026');
    const admin = await userRepo.create({
      email: 'admin@kconnect.test',
      fullName: 'Admin User',
      role: 'admin',
      status: 'active',
      passwordHash,
    });
    await userRepo.create({
      email: 'manager@kconnect.test',
      fullName: 'Manager User',
      role: 'manager',
      status: 'active',
      passwordHash,
    });
    const lead = await userRepo.create({
      email: 'lead@kconnect.test',
      fullName: 'Lead User',
      role: 'agent',
      status: 'active',
      passwordHash,
    });
    const agent = await userRepo.create({
      email: 'agent@kconnect.test',
      fullName: 'Agent User',
      role: 'agent',
      status: 'active',
      passwordHash,
    });

    adminId = admin.id;
    leadId = lead.id;
    agentId = agent.id;

    adminToken = (await loginAs('admin@kconnect.test', 'StandardPass#2026')).access_token;
    managerToken = (await loginAs('manager@kconnect.test', 'StandardPass#2026')).access_token;
    leadToken = (await loginAs('lead@kconnect.test', 'StandardPass#2026')).access_token;
    agentToken = (await loginAs('agent@kconnect.test', 'StandardPass#2026')).access_token;

    // Seed two teams via admin API
    const alphaRes = await request(app.getHttpServer())
      .post('/api/v1/teams')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ name: 'Support Alpha', assignment_strategy: 'round_robin' })
      .expect(201);
    teamAlphaId = (alphaRes.body as ApiSuccess<TeamResponse>).data.id;

    const betaRes = await request(app.getHttpServer())
      .post('/api/v1/teams')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ name: 'Billing Beta', assignment_strategy: 'least_loaded' })
      .expect(201);
    teamBetaId = (betaRes.body as ApiSuccess<TeamResponse>).data.id;

    // Assign lead (as lead) and agent (as member) to Support Alpha only
    await request(app.getHttpServer())
      .post(`/api/v1/teams/${teamAlphaId}/members`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ user_id: leadId, role: 'lead' })
      .expect(201);

    await request(app.getHttpServer())
      .post(`/api/v1/teams/${teamAlphaId}/members`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ user_id: agentId, role: 'member' })
      .expect(201);
  });

  afterAll(async () => {
    await app.close();
    restoreEnv();
    await mongo.cleanup();
  });

  describe('FR-USR-001 Users CRUD, profile protection, disable/enable', () => {
    it('lists users with page pagination and filters (role, team_id, q)', async () => {
      const res = await request(app.getHttpServer())
        .get(`/api/v1/users?team_id=${teamAlphaId}&page=1&limit=10`)
        .set('Authorization', `Bearer ${managerToken}`)
        .expect(200);

      const body = res.body as ApiSuccess<
        UserResponse[],
        { request_id: string; page: number; limit: number; total: number }
      >;
      expect(body.data).toHaveLength(2);
      expect(body.meta.total).toBe(2);
      expect(body.meta.page).toBe(1);

      const searchRes = await request(app.getHttpServer())
        .get('/api/v1/users?q=Admin&role=admin')
        .set('Authorization', `Bearer ${adminToken}`)
        .expect(200);
      expect((searchRes.body as ApiSuccess<UserResponse[]>).data).toHaveLength(1);
    });

    it('allows self profile updates for agents while blocking privilege escalation and colleague edits', async () => {
      // Agent updates own locale & full_name -> allowed
      const selfOk = await request(app.getHttpServer())
        .patch(`/api/v1/users/${agentId}`)
        .set('Authorization', `Bearer ${agentToken}`)
        .send({ full_name: 'Agent Updated', locale: 'en' })
        .expect(200);
      expect((selfOk.body as ApiSuccess<UserResponse>).data.full_name).toBe('Agent Updated');
      expect((selfOk.body as ApiSuccess<UserResponse>).data.locale).toBe('en');

      // Agent tries to elevate own role -> 403 forbidden
      const escalate = await request(app.getHttpServer())
        .patch(`/api/v1/users/${agentId}`)
        .set('Authorization', `Bearer ${agentToken}`)
        .send({ role: 'admin' })
        .expect(403);
      expect((escalate.body as ApiFailure).error.code).toBe('forbidden');

      // Agent tries to edit colleague -> 403 forbidden
      await request(app.getHttpServer())
        .patch(`/api/v1/users/${leadId}`)
        .set('Authorization', `Bearer ${agentToken}`)
        .send({ full_name: 'Hacked' })
        .expect(403);

      // Agent CAN read colleague basic profile
      const readColleague = await request(app.getHttpServer())
        .get(`/api/v1/users/${leadId}`)
        .set('Authorization', `Bearer ${agentToken}`)
        .expect(200);
      expect((readColleague.body as ApiSuccess<UserResponse>).data.id).toBe(leadId);
    });

    it('rejects duplicate email on user creation and disables/enables users cleanly', async () => {
      const dup = await request(app.getHttpServer())
        .post('/api/v1/users')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ email: 'ADMIN@kconnect.test', full_name: 'Dup', role: 'agent' })
        .expect(409);
      expect((dup.body as ApiFailure).error.code).toBe('duplicate_resource');

      // Admin cannot disable self
      await request(app.getHttpServer())
        .post(`/api/v1/users/${adminId}/disable`)
        .set('Authorization', `Bearer ${adminToken}`)
        .expect(422);

      // Create active temp user, log in, disable -> sessions revoked & cannot log in; then enable
      const tempPass = 'TempUserPass#2026';
      const tempHash = await hasher.hash(tempPass);
      const tempUser = await userRepo.create({
        email: 'temp-disable@kconnect.test',
        fullName: 'Temp User',
        role: 'agent',
        status: 'active',
        passwordHash: tempHash,
      });

      const tempSession = await loginAs('temp-disable@kconnect.test', tempPass);

      const disabledRes = await request(app.getHttpServer())
        .post(`/api/v1/users/${tempUser.id}/disable`)
        .set('Authorization', `Bearer ${adminToken}`)
        .expect(200);
      expect((disabledRes.body as ApiSuccess<UserResponse>).data.status).toBe('disabled');
      expect((disabledRes.body as ApiSuccess<UserResponse>).data.availability).toBe('offline');

      // Disabled user cannot log in or refresh
      await request(app.getHttpServer())
        .post('/api/v1/auth/login')
        .set('X-Forwarded-For', nextIp())
        .send({ email: 'temp-disable@kconnect.test', password: tempPass })
        .expect(403);

      await request(app.getHttpServer())
        .post('/api/v1/auth/refresh')
        .send({ refresh_token: tempSession.refresh_token })
        .expect(401);

      // Re-enable restores active status and allows login
      const enabledRes = await request(app.getHttpServer())
        .post(`/api/v1/users/${tempUser.id}/enable`)
        .set('Authorization', `Bearer ${adminToken}`)
        .expect(200);
      expect((enabledRes.body as ApiSuccess<UserResponse>).data.status).toBe('active');

      await loginAs('temp-disable@kconnect.test', tempPass);
    });
  });

  describe('FR-USR-004 / T0.7.4 Presence endpoint', () => {
    it('updates availability, availability_changed_at, and emits user.presence_changed', async () => {
      const captured: UserPresenceChangedEvent[] = [];
      const handler = (event: UserPresenceChangedEvent) => {
        captured.push(event);
      };
      eventEmitter.on(DOMAIN_EVENTS.USER_PRESENCE_CHANGED, handler);

      try {
        const res = await request(app.getHttpServer())
          .put('/api/v1/users/me/availability')
          .set('Authorization', `Bearer ${agentToken}`)
          .send({ availability: 'online' })
          .expect(200);

        const data = (res.body as ApiSuccess<UserResponse>).data;
        expect(data.availability).toBe('online');
        expect(data.availability_changed_at).toBeTruthy();

        expect(captured).toHaveLength(1);
        expect(captured[0]).toMatchObject({
          userId: agentId,
          previousAvailability: 'offline',
          availability: 'online',
        });
      } finally {
        eventEmitter.off(DOMAIN_EVENTS.USER_PRESENCE_CHANGED, handler);
      }
    });
  });

  describe('FR-USR-002 / T0.7.2 Teams CRUD, uniqueness and soft delete guard', () => {
    it('enforces unique team names and unique (team_id, user_id) membership', async () => {
      const dupTeam = await request(app.getHttpServer())
        .post('/api/v1/teams')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ name: 'support alpha' })
        .expect(409);
      expect((dupTeam.body as ApiFailure).error.code).toBe('duplicate_resource');

      const dupMember = await request(app.getHttpServer())
        .post(`/api/v1/teams/${teamAlphaId}/members`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ user_id: agentId, role: 'member' })
        .expect(409);
      expect((dupMember.body as ApiFailure).error.code).toBe('duplicate_resource');
    });

    it('blocks soft delete when open tickets exist unless reassign_to_team_id is provided', async () => {
      const disposableRes = await request(app.getHttpServer())
        .post('/api/v1/teams')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ name: 'Temp Queue' })
        .expect(201);
      const disposableId = (disposableRes.body as ApiSuccess<TeamResponse>).data.id;

      openTicketCountByTeam.set(disposableId, 4);

      const blocked = await request(app.getHttpServer())
        .delete(`/api/v1/teams/${disposableId}`)
        .set('Authorization', `Bearer ${adminToken}`)
        .expect(409);
      expect((blocked.body as ApiFailure).error.code).toBe('has_open_tickets');

      await request(app.getHttpServer())
        .delete(`/api/v1/teams/${disposableId}?reassign_to_team_id=${teamBetaId}`)
        .set('Authorization', `Bearer ${adminToken}`)
        .expect(200);

      expect(reassignedCalls).toContainEqual({ from: disposableId, to: teamBetaId });

      // Soft-deleted team returns 404
      await request(app.getHttpServer())
        .get(`/api/v1/teams/${disposableId}`)
        .set('Authorization', `Bearer ${adminToken}`)
        .expect(404);
    });

    it('returns live team stats for manager, admin, and own team lead', async () => {
      const res = await request(app.getHttpServer())
        .get(`/api/v1/teams/${teamAlphaId}/stats`)
        .set('Authorization', `Bearer ${leadToken}`)
        .expect(200);

      const stats = (res.body as ApiSuccess<TeamStatsResponse>).data;
      expect(stats.team_id).toBe(teamAlphaId);
      expect(stats.member_count).toBe(2);
      expect(stats.online_agent_count).toBe(1);
    });
  });

  describe('T0.7.5 Table-driven HTTP RBAC allow/deny assertions (403 / 404)', () => {
    it('enforces role and team scoping across all Users and Teams endpoints', async () => {
      const tokens: Record<'agent' | 'lead' | 'manager' | 'admin', string> = {
        agent: agentToken,
        lead: leadToken,
        manager: managerToken,
        admin: adminToken,
      };

      const cases: Array<{
        label: string;
        role: 'agent' | 'lead' | 'manager' | 'admin';
        method: 'get' | 'post' | 'patch' | 'put' | 'delete';
        path: string;
        body?: Record<string, unknown>;
        expectedStatus: number;
      }> = [
        // GET /users (M+)
        {
          label: 'agent denied GET /users',
          role: 'agent',
          method: 'get',
          path: '/api/v1/users',
          expectedStatus: 403,
        },
        {
          label: 'lead denied GET /users',
          role: 'lead',
          method: 'get',
          path: '/api/v1/users',
          expectedStatus: 403,
        },
        {
          label: 'manager allowed GET /users',
          role: 'manager',
          method: 'get',
          path: '/api/v1/users',
          expectedStatus: 200,
        },
        {
          label: 'admin allowed GET /users',
          role: 'admin',
          method: 'get',
          path: '/api/v1/users',
          expectedStatus: 200,
        },

        // POST /users (A only)
        {
          label: 'manager denied POST /users',
          role: 'manager',
          method: 'post',
          path: '/api/v1/users',
          body: { email: 'm-try@kconnect.test', full_name: 'Try', role: 'agent' },
          expectedStatus: 403,
        },
        {
          label: 'agent denied POST /users',
          role: 'agent',
          method: 'post',
          path: '/api/v1/users',
          body: { email: 'a-try@kconnect.test', full_name: 'Try', role: 'agent' },
          expectedStatus: 403,
        },

        // GET /teams?scope=all (M+ only)
        {
          label: 'agent denied GET /teams?scope=all',
          role: 'agent',
          method: 'get',
          path: '/api/v1/teams?scope=all',
          expectedStatus: 403,
        },
        {
          label: 'manager allowed GET /teams?scope=all',
          role: 'manager',
          method: 'get',
          path: '/api/v1/teams?scope=all',
          expectedStatus: 200,
        },

        // GET /teams/:id IDOR defense (404 for non-member agent, 200 for member & manager)
        {
          label: 'agent allowed GET own team',
          role: 'agent',
          method: 'get',
          path: `/api/v1/teams/${teamAlphaId}`,
          expectedStatus: 200,
        },
        {
          label: 'agent receives 404 on non-member team (IDOR)',
          role: 'agent',
          method: 'get',
          path: `/api/v1/teams/${teamBetaId}`,
          expectedStatus: 404,
        },
        {
          label: 'manager allowed GET any team',
          role: 'manager',
          method: 'get',
          path: `/api/v1/teams/${teamBetaId}`,
          expectedStatus: 200,
        },

        // PATCH /teams/:id (A only)
        {
          label: 'manager denied PATCH /teams/:id',
          role: 'manager',
          method: 'patch',
          path: `/api/v1/teams/${teamAlphaId}`,
          body: { description: 'No' },
          expectedStatus: 403,
        },
        {
          label: 'admin allowed PATCH /teams/:id',
          role: 'admin',
          method: 'patch',
          path: `/api/v1/teams/${teamAlphaId}`,
          body: { description: 'Updated' },
          expectedStatus: 200,
        },

        // PUT /teams/:id/members (A or team lead of THAT team)
        {
          label: 'regular agent denied PUT /teams/:id/members',
          role: 'agent',
          method: 'put',
          path: `/api/v1/teams/${teamAlphaId}/members`,
          body: { members: [{ user_id: leadId, role: 'lead' }] },
          expectedStatus: 403,
        },
        {
          label: 'lead denied PUT other team members',
          role: 'lead',
          method: 'put',
          path: `/api/v1/teams/${teamBetaId}/members`,
          body: { members: [{ user_id: leadId, role: 'lead' }] },
          expectedStatus: 403,
        },
        {
          label: 'lead allowed PUT own team members',
          role: 'lead',
          method: 'put',
          path: `/api/v1/teams/${teamAlphaId}/members`,
          body: {
            members: [
              { user_id: leadId, role: 'lead' },
              { user_id: agentId, role: 'member' },
            ],
          },
          expectedStatus: 200,
        },

        // GET /teams/:id/stats (M+, or lead of own team)
        {
          label: 'agent denied GET team stats',
          role: 'agent',
          method: 'get',
          path: `/api/v1/teams/${teamAlphaId}/stats`,
          expectedStatus: 403,
        },
        {
          label: 'lead denied GET other team stats',
          role: 'lead',
          method: 'get',
          path: `/api/v1/teams/${teamBetaId}/stats`,
          expectedStatus: 403,
        },
        {
          label: 'manager allowed GET any team stats',
          role: 'manager',
          method: 'get',
          path: `/api/v1/teams/${teamBetaId}/stats`,
          expectedStatus: 200,
        },
      ];

      for (const tc of cases) {
        const req = request(app.getHttpServer())
          [tc.method](tc.path)
          .set('Authorization', `Bearer ${tokens[tc.role]}`);
        const res = tc.body ? await req.send(tc.body) : await req;
        expect({ label: tc.label, status: res.status }).toEqual({
          label: tc.label,
          status: tc.expectedStatus,
        });
      }

      // Verify team members remained intact and listable
      const membersRes = await request(app.getHttpServer())
        .get(`/api/v1/teams/${teamAlphaId}/members`)
        .set('Authorization', `Bearer ${agentToken}`)
        .expect(200);
      expect((membersRes.body as ApiSuccess<TeamMemberResponse[]>).data).toHaveLength(2);
    });
  });
});
