import { randomBytes } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../../../app.module';
import { configureApplication } from '../../../bootstrap.util';
import { verifyAccessToken } from '../../../common/auth/jwt-token.util';
import { MAIL_PORT } from '../../../common/mail/mail.port';
import {
  clearAllCollections,
  startTestMongoReplSet,
  type TestMongoContext,
} from '../../../../test/helpers/mongo-replset.util';
import {
  SignupService,
  type PlatformSignupPolicy,
  type PlatformSignupPolicyPort,
} from '../application/signup.service';

describe('S6.4 Self-Serve Signup, Onboarding, Slug Rules & Anti-Abuse (T6.4.1 - T6.4.5)', () => {
  jest.setTimeout(60_000);

  let mongoCtx: TestMongoContext;
  let app: INestApplication;
  let signupService: SignupService;
  const jwtSecret = randomBytes(32).toString('hex');
  const encryptionKey = randomBytes(32).toString('base64');

  let activePolicy: PlatformSignupPolicy = {
    signupEnabled: true,
    signupMode: 'open',
    maxFreeWorkspacesPerUser: 3,
  };

  const policyMock: PlatformSignupPolicyPort = {
    async getSignupPolicy() {
      return Promise.resolve(activePolicy);
    },
  };

  beforeAll(async () => {
    mongoCtx = await startTestMongoReplSet();
    process.env.NODE_ENV = 'test';
    process.env.MONGODB_URI = mongoCtx.uri;
    process.env.MONGODB_DB_NAME = mongoCtx.dbName;
    process.env.JWT_ACCESS_SECRET = jwtSecret;
    process.env.APP_ENCRYPTION_KEY = encryptionKey;
    process.env.ENABLE_SCHEDULED_JOBS = 'false';

    const mod = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(MAIL_PORT)
      .useValue({ send: jest.fn().mockResolvedValue({ messageId: 'mock-id' }) })
      .compile();

    app = mod.createNestApplication();
    configureApplication(app);
    await app.init();

    signupService = app.get(SignupService);
    Object.defineProperty(signupService, 'policyPort', {
      value: policyMock,
      writable: true,
    });
  });

  afterAll(async () => {
    if (app) await app.close();
    if (mongoCtx) await mongoCtx.cleanup();
  });

  beforeEach(async () => {
    activePolicy = {
      signupEnabled: true,
      signupMode: 'open',
      maxFreeWorkspacesPerUser: 3,
    };
    await clearAllCollections(mongoCtx.connection);
  });

  it('checks slug availability, provisions Free workspace + starter resources, enforces email verification gate, and tracks onboarding', async () => {
    const httpServer = app.getHttpServer() as Parameters<typeof request>[0];

    // 1. Slug availability checks (T6.4.2)
    const availOk = await request(httpServer)
      .get('/api/v1/workspaces/slug-available?slug=hoa-sen-care')
      .expect(200);
    expect((availOk.body as { data: { available: boolean } }).data.available).toBe(true);

    const reserved = await request(httpServer)
      .get('/api/v1/workspaces/slug-available?slug=admin')
      .expect(200);
    expect((reserved.body as { data: { available: boolean; reason: string } }).data).toMatchObject({
      available: false,
      reason: 'reserved',
    });

    const invalid = await request(httpServer)
      .get('/api/v1/workspaces/slug-available?slug=a--b')
      .expect(200);
    expect((invalid.body as { data: { available: boolean; reason: string } }).data).toMatchObject({
      available: false,
      reason: 'invalid',
    });

    // 2. Self-serve signup (T6.4.1)
    const signupRes = await request(httpServer)
      .post('/api/v1/auth/signup')
      .send({
        email: 'founder@hoasen.vn',
        password: 'StrongSignupPass#2026',
        full_name: 'Lan Pham',
        workspace_name: 'Hoa Sen Care',
        workspace_slug: 'hoa-sen-care',
        locale: 'vi',
      })
      .expect(201);

    const signupData = (
      signupRes.body as {
        data: {
          access_token: string;
          workspace: { id: string; slug: string; status: string };
          default_team_id: string | null;
          default_channel_id: string | null;
          email_verification_token: string;
        };
      }
    ).data;

    expect(signupData.workspace.slug).toBe('hoa-sen-care');
    expect(signupData.workspace.status).toBe('active');
    expect(signupData.default_team_id).toBeTruthy();
    expect(signupData.default_channel_id).toBeTruthy();
    expect(signupData.email_verification_token).toBeTruthy();

    const claims = verifyAccessToken(signupData.access_token, jwtSecret);
    expect(claims.wid).toBe(signupData.workspace.id);
    expect(claims.wrole).toBe('owner');

    // Slug is now taken
    const taken = await request(httpServer)
      .get('/api/v1/workspaces/slug-available?slug=hoa-sen-care')
      .expect(200);
    expect((taken.body as { data: { available: boolean; reason: string } }).data).toMatchObject({
      available: false,
      reason: 'taken',
    });

    // 3. Email verification gate blocks inviting teammates before verification (T6.4.3)
    await request(httpServer)
      .post('/api/v1/workspaces/current/invitations')
      .set('Authorization', `Bearer ${signupData.access_token}`)
      .send({ email: 'agent1@hoasen.vn', role: 'agent' })
      .expect(403);

    // Onboarding status shows unverified email + seeded channel & canned reply
    const onbBefore = await request(httpServer)
      .get('/api/v1/workspaces/current/onboarding')
      .set('Authorization', `Bearer ${signupData.access_token}`)
      .expect(200);
    expect(
      (
        onbBefore.body as {
          data: { email_verified: boolean; has_channel: boolean; has_canned_reply: boolean };
        }
      ).data,
    ).toMatchObject({
      email_verified: false,
      has_channel: true,
      has_canned_reply: true,
    });

    // Verify email -> gate opens!
    await request(httpServer)
      .post('/api/v1/auth/verify-email')
      .send({ token: signupData.email_verification_token })
      .expect(200);

    const onbAfter = await request(httpServer)
      .get('/api/v1/workspaces/current/onboarding')
      .set('Authorization', `Bearer ${signupData.access_token}`)
      .expect(200);
    expect((onbAfter.body as { data: { email_verified: boolean } }).data.email_verified).toBe(true);

    // Inviting teammate now succeeds
    await request(httpServer)
      .post('/api/v1/workspaces/current/invitations')
      .set('Authorization', `Bearer ${signupData.access_token}`)
      .send({ email: 'agent1@hoasen.vn', role: 'agent' })
      .expect(201);
  });

  it('enforces disposable email blocklist, honeypot, and signup_mode / kill-switch settings', async () => {
    const httpServer = app.getHttpServer() as Parameters<typeof request>[0];

    // Disposable email blocked
    await request(httpServer)
      .post('/api/v1/auth/signup')
      .send({
        email: 'bot@mailinator.com',
        password: 'StrongSignupPass#2026',
        full_name: 'Bot User',
        workspace_name: 'Spam Shop',
      })
      .expect(422);

    // Honeypot triggered
    await request(httpServer)
      .post('/api/v1/auth/signup')
      .send({
        email: 'real@company.vn',
        password: 'StrongSignupPass#2026',
        full_name: 'Honeypot Bot',
        workspace_name: 'Real Shop',
        website: 'https://spam.example.com',
      })
      .expect(422);

    // Closed signup mode blocks signup with 403
    activePolicy = { signupEnabled: true, signupMode: 'closed', maxFreeWorkspacesPerUser: 3 };
    await request(httpServer)
      .post('/api/v1/auth/signup')
      .send({
        email: 'real@company.vn',
        password: 'StrongSignupPass#2026',
        full_name: 'Real User',
        workspace_name: 'Real Shop',
      })
      .expect(403);

    // Kill switch disabled blocks signup with 403
    activePolicy = { signupEnabled: false, signupMode: 'open', maxFreeWorkspacesPerUser: 3 };
    await request(httpServer)
      .post('/api/v1/auth/signup')
      .send({
        email: 'real@company.vn',
        password: 'StrongSignupPass#2026',
        full_name: 'Real User',
        workspace_name: 'Real Shop',
      })
      .expect(403);
  });
});
