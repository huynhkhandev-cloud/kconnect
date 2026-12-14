import { randomBytes } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { getModelToken } from '@nestjs/mongoose';
import { Test } from '@nestjs/testing';
import type { AuthMeResponse, AuthTokensResponse } from '@kconnect/shared';
import type { Model } from 'mongoose';
import request from 'supertest';
import type { App } from 'supertest/types';
import { AppModule } from '../../../app.module';
import { configureApplication } from '../../../bootstrap.util';
import { signAccessToken, verifyAccessToken } from '../../../common/auth/jwt-token.util';
import { MAIL_PORT, type MailMessage, type MailPort } from '../../../common/mail/mail.port';
import {
  startTestMongoReplSet,
  type TestMongoContext,
} from '../../../../test/helpers/mongo-replset.util';
import { AUDIT_LOG_REPOSITORY, type AuditLogRepository } from '../../audit';
import { USER_REPOSITORY, type UserRepository } from '../../users';
import { PasswordHasherService } from '../domain/password-hasher.service';
import {
  PasswordResetDocument,
  type HydratedPasswordResetDocument,
} from '../infrastructure/schemas/password-reset.schema';
import {
  RefreshTokenDocument,
  type HydratedRefreshTokenDocument,
} from '../infrastructure/schemas/refresh-token.schema';

interface ApiSuccess<T> {
  success: true;
  data: T;
  error: null;
  meta: { request_id: string };
}

interface ApiFailure {
  success: false;
  data: null;
  error: {
    code: string;
    message: string;
    details?: Array<{ field?: string; issue: string }>;
  };
  meta: { request_id: string };
}

function extractTokenFromMail(message: MailMessage): string {
  const match = /[?&]token=([^&\s]+)/.exec(message.text);
  if (!match?.[1]) {
    throw new Error(`No token query param found in mail text: ${message.text}`);
  }
  return decodeURIComponent(match[1]);
}

describe('FR-AUTH-001..006 Auth integration suite (MongoDB replica set)', () => {
  jest.setTimeout(60_000);

  let mongo: TestMongoContext;
  let app: INestApplication<App>;
  let restoreEnv: () => void;
  let jwtSecret: string;
  let sentMails: MailMessage[];
  let userRepo: UserRepository;
  let hasher: PasswordHasherService;
  let auditRepo: AuditLogRepository;
  let refreshModel: Model<HydratedRefreshTokenDocument>;
  let resetModel: Model<HydratedPasswordResetDocument>;
  let ipCounter = 1;

  const nextIp = (): string => `10.10.0.${ipCounter++}`;

  beforeAll(async () => {
    mongo = await startTestMongoReplSet();
    jwtSecret = randomBytes(32).toString('hex');
    sentMails = [];

    const prevEnv: Record<string, string | undefined> = {};
    const nextEnv: Record<string, string> = {
      NODE_ENV: 'test',
      PORT: '4000',
      API_PUBLIC_URL: 'http://localhost:4000',
      DASHBOARD_URL: 'http://localhost:3000',
      MONGODB_URI: mongo.uri,
      MONGODB_DB_NAME: mongo.dbName,
      JWT_ACCESS_SECRET: jwtSecret,
      JWT_ACCESS_TTL_SECONDS: '900',
      REFRESH_TOKEN_TTL_DAYS: '7',
      APP_ENCRYPTION_KEY: randomBytes(32).toString('base64'),
      RATE_LIMIT_LOGIN_PER_MIN: '10',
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

    const fakeMail: MailPort = {
      send: (message) => {
        sentMails.push(message);
        return Promise.resolve();
      },
    };

    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(MAIL_PORT)
      .useValue(fakeMail)
      .compile();

    app = moduleRef.createNestApplication({ bodyParser: false });
    configureApplication(app);
    await app.init();

    userRepo = app.get<UserRepository>(USER_REPOSITORY);
    hasher = app.get(PasswordHasherService);
    auditRepo = app.get<AuditLogRepository>(AUDIT_LOG_REPOSITORY);
    refreshModel = app.get<Model<HydratedRefreshTokenDocument>>(
      getModelToken(RefreshTokenDocument.name),
    );
    resetModel = app.get<Model<HydratedPasswordResetDocument>>(
      getModelToken(PasswordResetDocument.name),
    );
  });

  afterAll(async () => {
    await app.close();
    restoreEnv();
    await mongo.cleanup();
  });

  async function seedActiveUser(params: {
    email: string;
    password: string;
    role?: 'admin' | 'manager' | 'agent';
    fullName?: string;
    status?: 'active' | 'disabled' | 'invited';
  }) {
    const passwordHash = await hasher.hash(params.password);
    return userRepo.create({
      email: params.email,
      fullName: params.fullName ?? 'Test User',
      role: params.role ?? 'agent',
      status: params.status ?? 'active',
      passwordHash,
    });
  }

  describe('FR-AUTH-001 Login, JWT claims, AuthGuard and GET /auth/me', () => {
    it('logs in with valid credentials, returns valid HS256 JWT claims, and resolves /auth/me', async () => {
      const user = await seedActiveUser({
        email: 'agent-login@kconnect.test',
        password: 'StrongPassword#2026',
        role: 'agent',
        fullName: 'Linh Agent',
      });

      const loginRes = await request(app.getHttpServer())
        .post('/api/v1/auth/login')
        .set('X-Forwarded-For', nextIp())
        .send({ email: 'AGENT-LOGIN@kconnect.test', password: 'StrongPassword#2026' })
        .expect(200);

      const body = loginRes.body as ApiSuccess<AuthTokensResponse>;
      expect(body.success).toBe(true);
      expect(body.data.expires_in).toBe(900);
      expect(body.data.user).toMatchObject({
        id: user.id,
        email: 'agent-login@kconnect.test',
        full_name: 'Linh Agent',
        role: 'agent',
        status: 'active',
      });

      const claims = verifyAccessToken(body.data.access_token, jwtSecret);
      expect(claims.sub).toBe(user.id);
      expect(claims.role).toBe('agent');
      expect(claims.iss).toBe('kconnect-api');
      expect(claims.aud).toBe('kconnect-dashboard');
      expect(claims.exp - claims.iat).toBe(900);

      const meRes = await request(app.getHttpServer())
        .get('/api/v1/auth/me')
        .set('Authorization', `Bearer ${body.data.access_token}`)
        .expect(200);

      const meBody = meRes.body as ApiSuccess<AuthMeResponse>;
      expect(meBody.data.user.id).toBe(user.id);
      expect(meBody.data.permissions).toContain('tickets:read');
      expect(meBody.data.permissions).not.toContain('users:manage');
      expect(meBody.data.last_login_at).not.toBeNull();
    });

    it('returns identical invalid_credentials for wrong password and unknown email', async () => {
      await seedActiveUser({
        email: 'exists-check@kconnect.test',
        password: 'ValidPassword#2026',
      });

      const wrongPass = await request(app.getHttpServer())
        .post('/api/v1/auth/login')
        .set('X-Forwarded-For', nextIp())
        .send({ email: 'exists-check@kconnect.test', password: 'WrongPassword#2026' })
        .expect(401);

      const unknownEmail = await request(app.getHttpServer())
        .post('/api/v1/auth/login')
        .set('X-Forwarded-For', nextIp())
        .send({ email: 'nobody@kconnect.test', password: 'WrongPassword#2026' })
        .expect(401);

      expect((wrongPass.body as ApiFailure).error).toEqual((unknownEmail.body as ApiFailure).error);
      expect((wrongPass.body as ApiFailure).error.code).toBe('invalid_credentials');
    });

    it('rejects unauthenticated, tampered, expired tokens and disabled accounts on protected routes', async () => {
      const noHeader = await request(app.getHttpServer()).get('/api/v1/auth/me').expect(401);
      expect((noHeader.body as ApiFailure).error.code).toBe('unauthenticated');

      const badToken = await request(app.getHttpServer())
        .get('/api/v1/auth/me')
        .set('Authorization', 'Bearer not.a.jwt')
        .expect(401);
      expect((badToken.body as ApiFailure).error.code).toBe('unauthenticated');

      const disabledUser = await seedActiveUser({
        email: 'disabled-user@kconnect.test',
        password: 'ValidPassword#2026',
        status: 'disabled',
      });

      const loginDisabled = await request(app.getHttpServer())
        .post('/api/v1/auth/login')
        .set('X-Forwarded-For', nextIp())
        .send({ email: 'disabled-user@kconnect.test', password: 'ValidPassword#2026' })
        .expect(403);
      expect((loginDisabled.body as ApiFailure).error.code).toBe('account_disabled');

      const forgedForDisabled = signAccessToken({
        userId: disabledUser.id,
        role: 'agent',
        sid: 'sid-disabled',
        secret: jwtSecret,
        ttlSeconds: 300,
      });

      const meDisabled = await request(app.getHttpServer())
        .get('/api/v1/auth/me')
        .set('Authorization', `Bearer ${forgedForDisabled}`)
        .expect(403);
      expect((meDisabled.body as ApiFailure).error.code).toBe('account_disabled');

      const expiredJwt = signAccessToken({
        userId: disabledUser.id,
        role: 'agent',
        sid: 'sid-expired',
        secret: jwtSecret,
        ttlSeconds: -10,
      });

      const meExpired = await request(app.getHttpServer())
        .get('/api/v1/auth/me')
        .set('Authorization', `Bearer ${expiredJwt}`)
        .expect(401);
      expect((meExpired.body as ApiFailure).error.code).toBe('token_expired');
    });
  });

  describe('FR-AUTH-002 Refresh token rotation, expiry and reuse detection', () => {
    it('rotates refresh tokens and revokes the entire family when a used token is replayed', async () => {
      await seedActiveUser({
        email: 'rotation@kconnect.test',
        password: 'RotatePassword#2026',
      });

      const loginRes = await request(app.getHttpServer())
        .post('/api/v1/auth/login')
        .set('X-Forwarded-For', nextIp())
        .send({ email: 'rotation@kconnect.test', password: 'RotatePassword#2026' })
        .expect(200);

      const rt1 = (loginRes.body as ApiSuccess<AuthTokensResponse>).data.refresh_token;

      // Legitimate rotation: rt1 -> rt2
      const refreshRes = await request(app.getHttpServer())
        .post('/api/v1/auth/refresh')
        .send({ refresh_token: rt1 })
        .expect(200);

      const rt2 = (refreshRes.body as ApiSuccess<AuthTokensResponse>).data.refresh_token;
      expect(rt2).not.toBe(rt1);

      // Replay of ALREADY-USED rt1 triggers reuse detection and revokes the entire family
      const reuseRes = await request(app.getHttpServer())
        .post('/api/v1/auth/refresh')
        .send({ refresh_token: rt1 })
        .expect(401);
      expect((reuseRes.body as ApiFailure).error.code).toBe('refresh_token_reused');

      // Now even the previously valid rt2 in the same family MUST be rejected
      const afterRevoke = await request(app.getHttpServer())
        .post('/api/v1/auth/refresh')
        .send({ refresh_token: rt2 })
        .expect(401);
      expect((afterRevoke.body as ApiFailure).error.code).toBe('unauthenticated');

      const audits = await auditRepo.findRecentByAction('auth.refresh_token_reused', 5);
      expect(audits.length).toBeGreaterThanOrEqual(1);
    });

    it('rejects expired refresh tokens with token_expired', async () => {
      await seedActiveUser({
        email: 'expired-rt@kconnect.test',
        password: 'ExpiredRtPassword#2026',
      });

      const loginRes = await request(app.getHttpServer())
        .post('/api/v1/auth/login')
        .set('X-Forwarded-For', nextIp())
        .send({ email: 'expired-rt@kconnect.test', password: 'ExpiredRtPassword#2026' })
        .expect(200);

      const rt = (loginRes.body as ApiSuccess<AuthTokensResponse>).data.refresh_token;
      const userId = (loginRes.body as ApiSuccess<AuthTokensResponse>).data.user.id;

      await refreshModel.updateMany(
        { user_id: userId },
        { $set: { expires_at: new Date(Date.now() - 60_000) } },
      );

      const expiredRes = await request(app.getHttpServer())
        .post('/api/v1/auth/refresh')
        .send({ refresh_token: rt })
        .expect(401);
      expect((expiredRes.body as ApiFailure).error.code).toBe('token_expired');
    });
  });

  describe('FR-AUTH-003 Logout, logout-all and role-change revocation', () => {
    it('revokes single session on logout and all sessions on logout-all', async () => {
      await seedActiveUser({
        email: 'logout-user@kconnect.test',
        password: 'LogoutPassword#2026',
      });

      const s1 = (
        (
          await request(app.getHttpServer())
            .post('/api/v1/auth/login')
            .set('X-Forwarded-For', nextIp())
            .send({ email: 'logout-user@kconnect.test', password: 'LogoutPassword#2026' })
            .expect(200)
        ).body as ApiSuccess<AuthTokensResponse>
      ).data;

      const s2 = (
        (
          await request(app.getHttpServer())
            .post('/api/v1/auth/login')
            .set('X-Forwarded-For', nextIp())
            .send({ email: 'logout-user@kconnect.test', password: 'LogoutPassword#2026' })
            .expect(200)
        ).body as ApiSuccess<AuthTokensResponse>
      ).data;

      // Logout session 1 only
      await request(app.getHttpServer())
        .post('/api/v1/auth/logout')
        .set('Authorization', `Bearer ${s1.access_token}`)
        .send({ refresh_token: s1.refresh_token })
        .expect(200);

      await request(app.getHttpServer())
        .post('/api/v1/auth/refresh')
        .send({ refresh_token: s1.refresh_token })
        .expect(401);

      // Session 2 still rotates cleanly
      const s2Rotated = (
        (
          await request(app.getHttpServer())
            .post('/api/v1/auth/refresh')
            .send({ refresh_token: s2.refresh_token })
            .expect(200)
        ).body as ApiSuccess<AuthTokensResponse>
      ).data;

      // Start session 3 and call logout-all
      const s3 = (
        (
          await request(app.getHttpServer())
            .post('/api/v1/auth/login')
            .set('X-Forwarded-For', nextIp())
            .send({ email: 'logout-user@kconnect.test', password: 'LogoutPassword#2026' })
            .expect(200)
        ).body as ApiSuccess<AuthTokensResponse>
      ).data;

      await request(app.getHttpServer())
        .post('/api/v1/auth/logout-all')
        .set('Authorization', `Bearer ${s3.access_token}`)
        .expect(200);

      await request(app.getHttpServer())
        .post('/api/v1/auth/refresh')
        .send({ refresh_token: s2Rotated.refresh_token })
        .expect(401);
      await request(app.getHttpServer())
        .post('/api/v1/auth/refresh')
        .send({ refresh_token: s3.refresh_token })
        .expect(401);
    });

    it('revokes user sessions when admin changes the user role', async () => {
      await seedActiveUser({
        email: 'admin-revoker@kconnect.test',
        password: 'AdminPassword#2026',
        role: 'admin',
      });
      const target = await seedActiveUser({
        email: 'role-change-target@kconnect.test',
        password: 'TargetPassword#2026',
        role: 'agent',
      });

      const adminLogin = (
        (
          await request(app.getHttpServer())
            .post('/api/v1/auth/login')
            .set('X-Forwarded-For', nextIp())
            .send({ email: 'admin-revoker@kconnect.test', password: 'AdminPassword#2026' })
            .expect(200)
        ).body as ApiSuccess<AuthTokensResponse>
      ).data;

      const targetLogin = (
        (
          await request(app.getHttpServer())
            .post('/api/v1/auth/login')
            .set('X-Forwarded-For', nextIp())
            .send({ email: 'role-change-target@kconnect.test', password: 'TargetPassword#2026' })
            .expect(200)
        ).body as ApiSuccess<AuthTokensResponse>
      ).data;

      await request(app.getHttpServer())
        .patch(`/api/v1/users/${target.id}`)
        .set('Authorization', `Bearer ${adminLogin.access_token}`)
        .send({ role: 'manager' })
        .expect(200);

      await request(app.getHttpServer())
        .post('/api/v1/auth/refresh')
        .send({ refresh_token: targetLogin.refresh_token })
        .expect(401);
    });
  });

  describe('FR-AUTH-004 & FR-AUTH-005 Invite (48h) and password reset (30m) single-use flows', () => {
    it('sends 48h invite email on user creation, activates account once, and rejects token reuse or expiry', async () => {
      await seedActiveUser({
        email: 'admin-inviter@kconnect.test',
        password: 'AdminPassword#2026',
        role: 'admin',
      });

      const adminLogin = (
        (
          await request(app.getHttpServer())
            .post('/api/v1/auth/login')
            .set('X-Forwarded-For', nextIp())
            .send({ email: 'admin-inviter@kconnect.test', password: 'AdminPassword#2026' })
            .expect(200)
        ).body as ApiSuccess<AuthTokensResponse>
      ).data;

      sentMails.length = 0;

      const createRes = await request(app.getHttpServer())
        .post('/api/v1/users')
        .set('Authorization', `Bearer ${adminLogin.access_token}`)
        .send({
          email: 'new-agent@kconnect.test',
          full_name: 'New Agent',
          role: 'agent',
        })
        .expect(201);

      const createdUserId = (createRes.body as ApiSuccess<{ id: string }>).data.id;
      expect(sentMails).toHaveLength(1);
      const inviteToken = extractTokenFromMail(sentMails[0]!);

      // Verify stored token is hashed and has ~48h TTL
      const resetRecord = await resetModel.findOne({ user_id: createdUserId, type: 'invite' });
      expect(resetRecord).not.toBeNull();
      expect(resetRecord!.token_hash).not.toBe(inviteToken);
      const ttlHours = (resetRecord!.expires_at.getTime() - Date.now()) / (60 * 60 * 1000);
      expect(ttlHours).toBeGreaterThan(47.5);
      expect(ttlHours).toBeLessThanOrEqual(48.1);

      // Accept invite succeeds once
      const acceptRes = await request(app.getHttpServer())
        .post('/api/v1/auth/accept-invite')
        .send({
          token: inviteToken,
          password: 'InvitedPassword#2026',
          full_name: 'Activated Agent',
        })
        .expect(200);

      expect((acceptRes.body as ApiSuccess<AuthTokensResponse>).data.user).toMatchObject({
        id: createdUserId,
        full_name: 'Activated Agent',
        status: 'active',
      });

      // Second use of the same invite token fails
      await request(app.getHttpServer())
        .post('/api/v1/auth/accept-invite')
        .send({
          token: inviteToken,
          password: 'AnotherPassword#2026',
        })
        .expect(401);

      // Expired invite token also fails
      sentMails.length = 0;
      const expiredUserRes = await request(app.getHttpServer())
        .post('/api/v1/users')
        .set('Authorization', `Bearer ${adminLogin.access_token}`)
        .send({
          email: 'expired-invite@kconnect.test',
          full_name: 'Expired Invite',
          role: 'agent',
        })
        .expect(201);

      const expiredUserId = (expiredUserRes.body as ApiSuccess<{ id: string }>).data.id;
      const expiredInviteToken = extractTokenFromMail(sentMails[0]!);
      await resetModel.updateMany(
        { user_id: expiredUserId, type: 'invite' },
        { $set: { expires_at: new Date(Date.now() - 1000) } },
      );

      await request(app.getHttpServer())
        .post('/api/v1/auth/accept-invite')
        .send({ token: expiredInviteToken, password: 'InvitedPassword#2026' })
        .expect(401);
    });

    it('returns 202 for unknown and known emails, enforces 30m single-use reset token, and revokes existing sessions', async () => {
      const user = await seedActiveUser({
        email: 'reset-me@kconnect.test',
        password: 'OldPassword#2026',
      });

      const oldSession = (
        (
          await request(app.getHttpServer())
            .post('/api/v1/auth/login')
            .set('X-Forwarded-For', nextIp())
            .send({ email: 'reset-me@kconnect.test', password: 'OldPassword#2026' })
            .expect(200)
        ).body as ApiSuccess<AuthTokensResponse>
      ).data;

      sentMails.length = 0;

      // Unknown email returns 202 and sends no mail
      await request(app.getHttpServer())
        .post('/api/v1/auth/forgot-password')
        .set('X-Forwarded-For', nextIp())
        .send({ email: 'does-not-exist@kconnect.test' })
        .expect(202);
      expect(sentMails).toHaveLength(0);

      // Known email returns 202 and sends 30m reset token
      await request(app.getHttpServer())
        .post('/api/v1/auth/forgot-password')
        .set('X-Forwarded-For', nextIp())
        .send({ email: 'reset-me@kconnect.test' })
        .expect(202);
      expect(sentMails).toHaveLength(1);

      const resetToken = extractTokenFromMail(sentMails[0]!);
      const record = await resetModel.findOne({ user_id: user.id, type: 'reset' });
      expect(record).not.toBeNull();
      const ttlMinutes = (record!.expires_at.getTime() - Date.now()) / (60 * 1000);
      expect(ttlMinutes).toBeGreaterThan(29);
      expect(ttlMinutes).toBeLessThanOrEqual(30.2);

      // Reset password
      await request(app.getHttpServer())
        .post('/api/v1/auth/reset-password')
        .send({ token: resetToken, new_password: 'BrandNewPassword#2026' })
        .expect(200);

      // Old refresh token is revoked
      await request(app.getHttpServer())
        .post('/api/v1/auth/refresh')
        .send({ refresh_token: oldSession.refresh_token })
        .expect(401);

      // Reusing reset token fails
      await request(app.getHttpServer())
        .post('/api/v1/auth/reset-password')
        .send({ token: resetToken, new_password: 'SecondPassword#2026' })
        .expect(401);

      // Login with new password works
      await request(app.getHttpServer())
        .post('/api/v1/auth/login')
        .set('X-Forwarded-For', nextIp())
        .send({ email: 'reset-me@kconnect.test', password: 'BrandNewPassword#2026' })
        .expect(200);
    });
  });

  describe('FR-AUTH-006 Account lockout after 5 failures, IP throttling and audit logging', () => {
    it('locks the account after 5 failed attempts, returns account_locked on the 6th, and writes audit entries', async () => {
      const user = await seedActiveUser({
        email: 'lockout-target@kconnect.test',
        password: 'RealPassword#2026',
      });

      // 5 failed attempts -> invalid_credentials
      for (let i = 0; i < 5; i++) {
        const res = await request(app.getHttpServer())
          .post('/api/v1/auth/login')
          .set('X-Forwarded-For', nextIp())
          .send({ email: 'lockout-target@kconnect.test', password: 'WrongPassword#2026' })
          .expect(401);
        expect((res.body as ApiFailure).error.code).toBe('invalid_credentials');
      }

      // 6th attempt (even with the correct password) -> 403 account_locked
      const lockedRes = await request(app.getHttpServer())
        .post('/api/v1/auth/login')
        .set('X-Forwarded-For', nextIp())
        .send({ email: 'lockout-target@kconnect.test', password: 'RealPassword#2026' })
        .expect(403);
      expect((lockedRes.body as ApiFailure).error.code).toBe('account_locked');

      const lockoutAudits = await auditRepo.findRecentByAction('auth.account_locked', 10);
      expect(lockoutAudits.some((entry) => entry.entityId === user.id)).toBe(true);

      const failedAudits = await auditRepo.findRecentByAction('auth.login_failed', 20);
      expect(
        failedAudits.filter((entry) => entry.entityId === user.id).length,
      ).toBeGreaterThanOrEqual(6);
    });

    it('throttles login requests by IP at RATE_LIMIT_LOGIN_PER_MIN (10/min)', async () => {
      const attackerIp = '198.51.100.77';

      for (let i = 0; i < 10; i++) {
        await request(app.getHttpServer())
          .post('/api/v1/auth/login')
          .set('X-Forwarded-For', attackerIp)
          .send({ email: `brute-${i}@kconnect.test`, password: 'WrongPassword#2026' })
          .expect(401);
      }

      const throttled = await request(app.getHttpServer())
        .post('/api/v1/auth/login')
        .set('X-Forwarded-For', attackerIp)
        .send({ email: 'brute-11@kconnect.test', password: 'WrongPassword#2026' })
        .expect(429);

      expect((throttled.body as ApiFailure).error.code).toBe('rate_limited');
    });
  });
});
