import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { AuditLogResponse } from '@kconnect/shared';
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

interface ApiSuccess<T> {
  success: true;
  data: T;
  meta: { next_cursor?: string | null; has_more?: boolean };
}

describe('NFR-SEC / E2E-08 & T1.13.2/T1.13.5 Audit logs API and role checks', () => {
  jest.setTimeout(60_000);

  let mongoCtx: TestMongoContext;
  let app: INestApplication;
  let adminToken: string;
  let managerToken: string;
  let agentToken: string;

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
    process.env['JWT_ACCESS_SECRET'] = 'test-audit-jwt-secret-must-be-at-least-32-chars!!';
    process.env['APP_ENCRYPTION_KEY'] = Buffer.alloc(32, 14).toString('base64');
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

    const userRepo = moduleRef.get<UserRepository>(USER_REPOSITORY);
    const hasher = moduleRef.get(PasswordHasherService);
    const pw = await hasher.hash('StrongPassword123!');

    await userRepo.create({
      email: 'admin@audit.test',
      fullName: 'Audit Admin',
      passwordHash: pw,
      role: 'admin',
      status: 'active',
    });
    await userRepo.create({
      email: 'manager@audit.test',
      fullName: 'Audit Manager',
      passwordHash: pw,
      role: 'manager',
      status: 'active',
    });
    await userRepo.create({
      email: 'agent@audit.test',
      fullName: 'Audit Agent',
      passwordHash: pw,
      role: 'agent',
      status: 'active',
    });

    adminToken = await loginAs('admin@audit.test');
    managerToken = await loginAs('manager@audit.test');
    agentToken = await loginAs('agent@audit.test');
  });

  afterAll(async () => {
    if (app) await app.close();
    if (mongoCtx) await mongoCtx.cleanup();
  });

  it('allows only admins to read /audit-logs (blocks manager & agent with 403) and supports filters + cursor pagination', async () => {
    // E2E-08: Agent and Manager are denied 403
    await request(server())
      .get('/api/v1/audit-logs')
      .set('Authorization', `Bearer ${agentToken}`)
      .expect(403);

    await request(server())
      .get('/api/v1/audit-logs')
      .set('Authorization', `Bearer ${managerToken}`)
      .expect(403);

    // Admin sees recorded login_success events and can paginate with cursor
    const page1 = await request(server())
      .get('/api/v1/audit-logs?action=auth.login_success&limit=2')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);

    const body1 = page1.body as ApiSuccess<AuditLogResponse[]>;
    expect(body1.data).toHaveLength(2);
    expect(body1.data.every((item) => item.action === 'auth.login_success')).toBe(true);
    expect(body1.meta.has_more).toBe(true);
    expect(body1.meta.next_cursor).toBeTruthy();

    const page2 = await request(server())
      .get(
        `/api/v1/audit-logs?action=auth.login_success&limit=2&cursor=${body1.meta.next_cursor ?? ''}`,
      )
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    const body2 = page2.body as ApiSuccess<AuditLogResponse[]>;
    expect(body2.data.length).toBeGreaterThanOrEqual(1);
    expect(body2.data[0]?.id).not.toBe(body1.data[0]?.id);
  });
});
