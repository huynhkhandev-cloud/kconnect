import { randomBytes } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type {
  AuthMeResponse,
  AuthTokensResponse,
  MfaChallengeResponse,
  TwoFactorEnableResponse,
  TwoFactorSetupResponse,
} from '@kconnect/shared';
import request from 'supertest';
import type { App } from 'supertest/types';
import { AppModule } from '../../../app.module';
import { configureApplication } from '../../../bootstrap.util';
import { MAIL_PORT, type MailPort } from '../../../common/mail/mail.port';
import {
  startTestMongoReplSet,
  type TestMongoContext,
} from '../../../../test/helpers/mongo-replset.util';
import { AUDIT_LOG_REPOSITORY, type AuditLogRepository } from '../../audit';
import { USER_REPOSITORY, type UserRepository } from '../../users';
import { PasswordHasherService } from '../domain/password-hasher.service';
import { generateTotpCode } from '../domain/totp.util';

interface ApiSuccess<T> {
  success: true;
  data: T;
}

interface ApiFailure {
  success: false;
  error: { code: string; message: string };
}

describe('FR-AUTH-007 & S2.10 Two-Factor Authentication TOTP (integration)', () => {
  jest.setTimeout(60_000);

  let mongoCtx: TestMongoContext;
  let app: INestApplication;
  let userRepo: UserRepository;
  let auditRepo: AuditLogRepository;
  let adminUserId: string;
  let adminToken: string;

  const server = (): App => app.getHttpServer() as App;

  beforeAll(async () => {
    mongoCtx = await startTestMongoReplSet();
    process.env['NODE_ENV'] = 'test';
    process.env['PORT'] = '4000';
    process.env['MONGODB_URI'] = mongoCtx.uri;
    process.env['MONGODB_DB_NAME'] = mongoCtx.dbName;
    process.env['JWT_ACCESS_SECRET'] = randomBytes(32).toString('hex');
    process.env['APP_ENCRYPTION_KEY'] = Buffer.alloc(32, 23).toString('base64');
    process.env['ENABLE_SCHEDULED_JOBS'] = 'false';
    process.env['LOG_LEVEL'] = 'silent';

    const fakeMail: MailPort = {
      send: () => Promise.resolve(),
    };

    const modRef = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(MAIL_PORT)
      .useValue(fakeMail)
      .compile();

    app = modRef.createNestApplication();
    configureApplication(app);
    await app.init();

    const hasher = app.get(PasswordHasherService);
    userRepo = app.get<UserRepository>(USER_REPOSITORY);
    auditRepo = app.get<AuditLogRepository>(AUDIT_LOG_REPOSITORY);
    const passwordHash = await hasher.hash('StrongAdminPass#2026');

    const admin = await userRepo.create({
      email: 'admin-2fa@kconnect.test',
      fullName: 'Admin TwoFactor',
      role: 'admin',
      status: 'active',
      passwordHash,
    });
    adminUserId = admin.id;

    const loginRes = await request(server())
      .post('/api/v1/auth/login')
      .send({ email: 'admin-2fa@kconnect.test', password: 'StrongAdminPass#2026' })
      .expect(200);
    adminToken = (loginRes.body as ApiSuccess<AuthTokensResponse>).data.access_token;
  });

  afterAll(async () => {
    await app?.close();
    await mongoCtx?.cleanup();
  });

  it('enrolls TOTP (AES-256-GCM encrypted secret), requires 2nd-step challenge, enforces single-use recovery codes, disables cleanly, and evaluates admin policy', async () => {
    // 1. Admin mandatory 2FA setting surfaces two_factor_setup_required=true before enrollment
    await request(server())
      .put('/api/v1/app-settings/security.require_2fa_for_admins')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ value: true })
      .expect(200);

    const meBefore = await request(server())
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect((meBefore.body as ApiSuccess<AuthMeResponse>).data.user.two_factor_enabled).toBe(false);
    expect((meBefore.body as ApiSuccess<AuthMeResponse>).data.two_factor_setup_required).toBe(true);

    // 2. Setup TOTP -> secret returned once, stored encrypted in DB, never leaked via users API
    const setupRes = await request(server())
      .post('/api/v1/auth/2fa/setup')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    const setupData = (setupRes.body as ApiSuccess<TwoFactorSetupResponse>).data;
    expect(setupData.secret.length).toBeGreaterThanOrEqual(24);
    expect(setupData.otpauth_uri).toContain('otpauth://totp/');
    expect(setupData.otpauth_uri).toContain(setupData.secret);

    const storedAfterSetup = await userRepo.findById(adminUserId);
    expect(storedAfterSetup?.twoFactor.isEnabled).toBe(false);
    expect(storedAfterSetup?.twoFactor.secretEncrypted).toBeTruthy();
    expect(storedAfterSetup?.twoFactor.secretEncrypted).not.toContain(setupData.secret);

    const userApiRes = await request(server())
      .get(`/api/v1/users/${adminUserId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect(JSON.stringify(userApiRes.body)).not.toContain(setupData.secret);
    expect(JSON.stringify(userApiRes.body)).not.toContain('secret_encrypted');

    // 3. Invalid code fails verification
    const badVerify = await request(server())
      .post('/api/v1/auth/2fa/verify')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ code: '000000' })
      .expect(401);
    expect((badVerify.body as ApiFailure).error.code).toBe('invalid_credentials');

    // 4. Valid TOTP code enables 2FA and returns 8 one-time recovery codes
    const validCode = generateTotpCode(setupData.secret);
    const enableRes = await request(server())
      .post('/api/v1/auth/2fa/verify')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ code: validCode })
      .expect(200);
    const enabled = (enableRes.body as ApiSuccess<TwoFactorEnableResponse>).data;
    expect(enabled.enabled).toBe(true);
    expect(enabled.recovery_codes).toHaveLength(8);

    const meAfter = await request(server())
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect((meAfter.body as ApiSuccess<AuthMeResponse>).data.user.two_factor_enabled).toBe(true);
    expect((meAfter.body as ApiSuccess<AuthMeResponse>).data.two_factor_setup_required).toBe(false);

    // 5. Login step 1 returns mfa_required + challenge_token (which cannot be used as access token)
    const loginStep1 = await request(server())
      .post('/api/v1/auth/login')
      .set('X-Forwarded-For', '10.20.0.1')
      .send({ email: 'admin-2fa@kconnect.test', password: 'StrongAdminPass#2026' })
      .expect(200);
    const challenge = (loginStep1.body as ApiSuccess<MfaChallengeResponse>).data;
    expect(challenge.mfa_required).toBe(true);
    expect(challenge.challenge_token.length).toBeGreaterThan(20);

    await request(server())
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${challenge.challenge_token}`)
      .expect(401);

    // 6. Challenge with wrong code fails, valid TOTP code succeeds
    await request(server())
      .post('/api/v1/auth/2fa/challenge')
      .set('X-Forwarded-For', '10.20.0.2')
      .send({ challenge_token: challenge.challenge_token, code: '999999' })
      .expect(401);

    const step2Totp = await request(server())
      .post('/api/v1/auth/2fa/challenge')
      .set('X-Forwarded-For', '10.20.0.3')
      .send({
        challenge_token: challenge.challenge_token,
        code: generateTotpCode(setupData.secret),
      })
      .expect(200);
    expect((step2Totp.body as ApiSuccess<AuthTokensResponse>).data.access_token).toBeTruthy();

    // 7. Recovery code works ONCE and cannot be reused
    const recoveryCode = enabled.recovery_codes[0]!;
    const step2Recovery = await request(server())
      .post('/api/v1/auth/2fa/challenge')
      .set('X-Forwarded-For', '10.20.0.4')
      .send({ challenge_token: challenge.challenge_token, code: recoveryCode })
      .expect(200);
    expect((step2Recovery.body as ApiSuccess<AuthTokensResponse>).data.access_token).toBeTruthy();

    // Reusing the exact same recovery code MUST fail
    await request(server())
      .post('/api/v1/auth/2fa/challenge')
      .set('X-Forwarded-For', '10.20.0.5')
      .send({ challenge_token: challenge.challenge_token, code: recoveryCode })
      .expect(401);

    // 8. Disable 2FA requires valid password + TOTP/recovery code
    await request(server())
      .post('/api/v1/auth/2fa/disable')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ password: 'WrongPassword!', code: generateTotpCode(setupData.secret) })
      .expect(401);

    const disableRes = await request(server())
      .post('/api/v1/auth/2fa/disable')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ password: 'StrongAdminPass#2026', code: generateTotpCode(setupData.secret) })
      .expect(200);
    expect((disableRes.body as ApiSuccess<{ disabled: true }>).data.disabled).toBe(true);

    // 9. Subsequent login issues tokens directly without MFA challenge
    const plainLogin = await request(server())
      .post('/api/v1/auth/login')
      .set('X-Forwarded-For', '10.20.0.6')
      .send({ email: 'admin-2fa@kconnect.test', password: 'StrongAdminPass#2026' })
      .expect(200);
    expect((plainLogin.body as ApiSuccess<AuthTokensResponse>).data.access_token).toBeTruthy();

    // 10. Audit events emitted for 2FA lifecycle
    const audits = await auditRepo.listCursor({ limit: 50 });
    const actions = audits.items.map((a) => a.action);
    expect(actions).toContain('auth.2fa_enabled');
    expect(actions).toContain('auth.2fa_failed');
    expect(actions).toContain('auth.2fa_recovery_used');
    expect(actions).toContain('auth.2fa_disabled');
  });
});
