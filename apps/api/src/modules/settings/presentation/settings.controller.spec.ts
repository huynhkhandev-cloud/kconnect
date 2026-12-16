import type { INestApplication } from '@nestjs/common';
import { getModelToken } from '@nestjs/mongoose';
import { Test } from '@nestjs/testing';
import type { BusinessHoursResponse, CannedResponseDto, TeamResponse } from '@kconnect/shared';
import type { Model } from 'mongoose';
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
import { ChannelAvailabilityService } from '../application/channel-availability.service';
import { CannedResponse } from '../infrastructure/canned-response.schema';

interface ApiSuccess<T> {
  success: true;
  data: T;
}

describe('FR-TKT-007 & FR-SLA-001 / S1.10 & S1.12 Settings API (Canned Responses & Business Hours)', () => {
  jest.setTimeout(60_000);

  let mongoCtx: TestMongoContext;
  let app: INestApplication;
  let availabilityService: ChannelAvailabilityService;

  let adminToken: string;
  let leadToken: string;
  let agentToken: string;
  let teamAId: string;
  let agentId: string;

  const server = (): App => app.getHttpServer() as App;

  async function loginAs(email: string): Promise<string> {
    const res = await request(server())
      .post('/api/v1/auth/login')
      .send({ email, password: 'StrongPassword123!' })
      .expect(200);
    return (res.body as ApiSuccess<{ access_token: string }>).data.access_token;
  }

  beforeAll(async () => {
    mongoCtx = await startTestMongoReplSet();
    process.env['NODE_ENV'] = 'test';
    process.env['PORT'] = '4000';
    process.env['MONGODB_URI'] = mongoCtx.uri;
    process.env['MONGODB_DB_NAME'] = mongoCtx.dbName;
    process.env['JWT_ACCESS_SECRET'] = 'test-settings-jwt-secret-must-be-at-least-32-chars!!';
    process.env['APP_ENCRYPTION_KEY'] = Buffer.alloc(32, 11).toString('base64');
    process.env['ENABLE_SCHEDULED_JOBS'] = 'false';
    process.env['LOG_LEVEL'] = 'silent';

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
    await moduleRef.get<Model<CannedResponse>>(getModelToken(CannedResponse.name)).init();

    availabilityService = moduleRef.get(ChannelAvailabilityService);
    const userRepo = moduleRef.get<UserRepository>(USER_REPOSITORY);
    const hasher = moduleRef.get(PasswordHasherService);
    const pw = await hasher.hash('StrongPassword123!');

    await userRepo.create({
      email: 'admin@settings.test',
      fullName: 'Settings Admin',
      passwordHash: pw,
      role: 'admin',
      status: 'active',
    });
    const lead = await userRepo.create({
      email: 'lead@settings.test',
      fullName: 'Team Lead',
      passwordHash: pw,
      role: 'agent',
      status: 'active',
    });
    const agent = await userRepo.create({
      email: 'agent@settings.test',
      fullName: 'Regular Agent',
      passwordHash: pw,
      role: 'agent',
      status: 'active',
    });
    agentId = agent.id;

    adminToken = await loginAs('admin@settings.test');
    leadToken = await loginAs('lead@settings.test');
    agentToken = await loginAs('agent@settings.test');

    const teamRes = await request(server())
      .post('/api/v1/teams')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ name: 'Settings Support' })
      .expect(201);
    teamAId = (teamRes.body as ApiSuccess<TeamResponse>).data.id;

    await request(server())
      .put(`/api/v1/teams/${teamAId}/members`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        members: [
          { user_id: lead.id, role: 'lead' },
          { user_id: agent.id, role: 'member' },
        ],
      })
      .expect(200);
  });

  afterAll(async () => {
    if (app) await app.close();
    if (mongoCtx) await mongoCtx.cleanup();
  });

  it('enforces scope permissions (global=admin, team=lead, personal=owner), unique shortcuts, and search', async () => {
    // Agent CANNOT create global or team canned responses
    await request(server())
      .post('/api/v1/canned-responses')
      .set('Authorization', `Bearer ${agentToken}`)
      .send({ shortcut: 'hello', title: 'Global Hi', content: 'Hi!', scope: 'global' })
      .expect(403);

    await request(server())
      .post('/api/v1/canned-responses')
      .set('Authorization', `Bearer ${agentToken}`)
      .send({
        shortcut: 'teamhi',
        title: 'Team Hi',
        content: 'Hi!',
        scope: 'team',
        team_id: teamAId,
      })
      .expect(403);

    // Admin creates global; Lead creates team; Agent creates personal
    const globalRes = await request(server())
      .post('/api/v1/canned-responses')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        shortcut: 'hello',
        title: 'Global Greeting',
        content: 'Hello {{contact.name}}, I am {{agent.name}}.',
        scope: 'global',
      })
      .expect(201);
    expect((globalRes.body as ApiSuccess<CannedResponseDto>).data.scope).toBe('global');

    // Duplicate shortcut in same scope -> 409 duplicate_resource
    await request(server())
      .post('/api/v1/canned-responses')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        shortcut: 'HELLO',
        title: 'Dup Global',
        content: 'Dup',
        scope: 'global',
      })
      .expect(409);

    const teamCanned = await request(server())
      .post('/api/v1/canned-responses')
      .set('Authorization', `Bearer ${leadToken}`)
      .send({
        shortcut: 'refund',
        title: 'Refund Policy',
        content: 'Ticket {{ticket.code}} refund initiated.',
        scope: 'team',
        team_id: teamAId,
      })
      .expect(201);
    const teamCannedId = (teamCanned.body as ApiSuccess<CannedResponseDto>).data.id;

    // Agent can reuse shortcut 'hello' in personal scope without conflict
    const personalRes = await request(server())
      .post('/api/v1/canned-responses')
      .set('Authorization', `Bearer ${agentToken}`)
      .send({
        shortcut: 'hello',
        title: 'My Personal Hi',
        content: 'Hey {{contact.name}}!',
        scope: 'personal',
      })
      .expect(201);
    const personalId = (personalRes.body as ApiSuccess<CannedResponseDto>).data.id;

    // Agent sees global + team + own personal (3 items), Lead does NOT see agent's personal
    const agentList = await request(server())
      .get('/api/v1/canned-responses')
      .set('Authorization', `Bearer ${agentToken}`)
      .expect(200);
    expect((agentList.body as ApiSuccess<CannedResponseDto[]>).data).toHaveLength(3);

    const searchRes = await request(server())
      .get('/api/v1/canned-responses?q=refund')
      .set('Authorization', `Bearer ${agentToken}`)
      .expect(200);
    expect((searchRes.body as ApiSuccess<CannedResponseDto[]>).data.map((c) => c.id)).toEqual([
      teamCannedId,
    ]);

    // Lead cannot delete Agent's personal response
    await request(server())
      .delete(`/api/v1/canned-responses/${personalId}`)
      .set('Authorization', `Bearer ${leadToken}`)
      .expect(403);

    // Agent can delete own personal response
    await request(server())
      .delete(`/api/v1/canned-responses/${personalId}`)
      .set('Authorization', `Bearer ${agentToken}`)
      .expect(200);
  });

  it('manages business_hours CRUD, rejects overlaps, and computes widget is_online from schedule + agent presence', async () => {
    // Non-admin cannot create business hours
    await request(server())
      .post('/api/v1/business-hours')
      .set('Authorization', `Bearer ${agentToken}`)
      .send({
        name: 'Forbidden Hours',
        time_zone: 'UTC',
        weekly_schedule: [],
      })
      .expect(403);

    // Overlapping intervals rejected with 400
    await request(server())
      .post('/api/v1/business-hours')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        name: 'Bad Overlap',
        time_zone: 'Asia/Ho_Chi_Minh',
        weekly_schedule: [
          {
            day: 1,
            intervals: [
              { start: '09:00', end: '13:00' },
              { start: '12:00', end: '17:00' },
            ],
          },
        ],
      })
      .expect(400);

    // Create default business hours (Mon 09:00-17:00 Asia/Ho_Chi_Minh)
    const created = await request(server())
      .post('/api/v1/business-hours')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        name: 'VN Office Hours',
        time_zone: 'Asia/Ho_Chi_Minh',
        weekly_schedule: [{ day: 1, intervals: [{ start: '09:00', end: '17:00' }] }],
        is_default: true,
      })
      .expect(201);
    const bhId = (created.body as ApiSuccess<BusinessHoursResponse>).data.id;

    // Mon 10:00 +07:00 = 03:00 UTC (within hours), but NO online agent yet -> isOnline = false
    const insideHours = new Date('2026-06-15T03:00:00.000Z');
    const outsideHours = new Date('2026-06-15T12:00:00.000Z'); // 19:00 +07:00

    const beforeOnline = await availabilityService.evaluate(teamAId, insideHours);
    expect(beforeOnline).toEqual({
      isWithinBusinessHours: true,
      hasOnlineAgent: false,
      isOnline: false,
    });

    // Set agent online -> inside hours becomes isOnline = true, outside hours stays false
    await request(server())
      .put('/api/v1/users/me/availability')
      .set('Authorization', `Bearer ${agentToken}`)
      .send({ availability: 'online' })
      .expect(200);
    void agentId;

    const whenOnlineInside = await availabilityService.evaluate(teamAId, insideHours);
    expect(whenOnlineInside).toEqual({
      isWithinBusinessHours: true,
      hasOnlineAgent: true,
      isOnline: true,
    });

    const whenOnlineOutside = await availabilityService.evaluate(teamAId, outsideHours);
    expect(whenOnlineOutside).toEqual({
      isWithinBusinessHours: false,
      hasOnlineAgent: true,
      isOnline: false,
    });

    // Update & list
    await request(server())
      .patch(`/api/v1/business-hours/${bhId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ name: 'VN Office Hours Updated' })
      .expect(200);

    const listRes = await request(server())
      .get('/api/v1/business-hours')
      .set('Authorization', `Bearer ${agentToken}`)
      .expect(200);
    expect((listRes.body as ApiSuccess<BusinessHoursResponse[]>).data[0]?.name).toBe(
      'VN Office Hours Updated',
    );
  });
});
