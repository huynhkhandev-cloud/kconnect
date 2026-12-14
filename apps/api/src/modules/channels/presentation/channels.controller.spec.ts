import { randomBytes } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { getConnectionToken } from '@nestjs/mongoose';
import { Test } from '@nestjs/testing';
import type {
  AuthTokensResponse,
  ChannelEmbedSnippetResponse,
  ChannelResponse,
  RotateChannelTokenResponse,
  RotateIdentitySecretResponse,
} from '@kconnect/shared';
import type { Connection } from 'mongoose';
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
import { ChannelsService } from '../application/channels.service';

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
  };
}

describe('FR-CHN-001 & T1.1.1..T1.1.3 Channels CRUD, origins, tokens & embed snippet suite', () => {
  jest.setTimeout(60_000);

  let mongo: TestMongoContext;
  let app: INestApplication<App>;
  let restoreEnv: () => void;
  let connection: Connection;
  let channelsService: ChannelsService;

  let adminToken: string;
  let managerToken: string;
  let agentToken: string;
  let ipCounter = 1;
  const nextIp = (): string => `10.30.0.${ipCounter++}`;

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
      API_PUBLIC_URL: 'https://chat.example.com',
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

    for (const [key, val] of Object.entries(nextEnv)) {
      prevEnv[key] = process.env[key];
      process.env[key] = val;
    }
    restoreEnv = () => {
      for (const [key, val] of Object.entries(prevEnv)) {
        if (val === undefined) {
          delete process.env[key];
        } else {
          process.env[key] = val;
        }
      }
    };

    const noopMail: MailPort = {
      send: () => Promise.resolve(),
    };

    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(MAIL_PORT)
      .useValue(noopMail)
      .compile();

    app = moduleRef.createNestApplication();
    configureApplication(app);
    await app.init();

    connection = moduleRef.get<Connection>(getConnectionToken());
    channelsService = moduleRef.get<ChannelsService>(ChannelsService);
    const userRepo = moduleRef.get<UserRepository>(USER_REPOSITORY);
    const hasher = moduleRef.get<PasswordHasherService>(PasswordHasherService);

    const passwordHash = await hasher.hash('StrongPass123!');
    await userRepo.create({
      email: 'admin@channels.test',
      fullName: 'Channel Admin',
      passwordHash,
      role: 'admin',
      status: 'active',
    });
    await userRepo.create({
      email: 'manager@channels.test',
      fullName: 'Channel Manager',
      passwordHash,
      role: 'manager',
      status: 'active',
    });
    await userRepo.create({
      email: 'agent@channels.test',
      fullName: 'Channel Agent',
      passwordHash,
      role: 'agent',
      status: 'active',
    });

    adminToken = (await loginAs('admin@channels.test', 'StrongPass123!')).access_token;
    managerToken = (await loginAs('manager@channels.test', 'StrongPass123!')).access_token;
    agentToken = (await loginAs('agent@channels.test', 'StrongPass123!')).access_token;
  });

  afterAll(async () => {
    await app?.close();
    await mongo?.cleanup();
    restoreEnv?.();
  });

  it('denies non-admin roles on channel endpoints with 403 forbidden', async () => {
    for (const token of [managerToken, agentToken]) {
      const listRes = await request(app.getHttpServer())
        .get('/api/v1/channels')
        .set('Authorization', `Bearer ${token}`)
        .expect(403);
      expect((listRes.body as ApiFailure).error.code).toBe('forbidden');

      const createRes = await request(app.getHttpServer())
        .post('/api/v1/channels')
        .set('Authorization', `Bearer ${token}`)
        .send({
          name: 'Unauthorized',
          allowed_origins: ['https://shop.example.com'],
        })
        .expect(403);
      expect((createRes.body as ApiFailure).error.code).toBe('forbidden');
    }
  });

  it('rejects wildcard and non-origin allowed_origins values with 400 validation_failed', async () => {
    for (const badOrigin of ['*', 'https://*.example.com', 'https://shop.example.com/chat']) {
      const res = await request(app.getHttpServer())
        .post('/api/v1/channels')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          name: 'Invalid Origin Channel',
          allowed_origins: [badOrigin],
        })
        .expect(400);
      expect((res.body as ApiFailure).error.code).toBe('validation_failed');
    }
  });

  it('supports full admin CRUD, write-only secrets, token & identity secret rotation, embed snippet and audit logs', async () => {
    // 1. Create channel with write-only config and custom widget settings
    const createRes = await request(app.getHttpServer())
      .post('/api/v1/channels')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        name: 'Storefront Web Chat',
        type: 'web_chat',
        allowed_origins: ['https://SHOP.example.com', 'https://shop.example.com'],
        is_identity_verification_required: true,
        requires_consent: true,
        widget_settings: {
          primary_color: '#0f766e',
          greeting: 'Xin chao! Chung toi co the giup gi?',
          position: 'left',
          locale_default: 'vi',
        },
        config: {
          webhook_secret: 'super-secret-value-never-returned',
        },
      })
      .expect(201);

    const created = (createRes.body as ApiSuccess<ChannelResponse>).data;
    expect(created.name).toBe('Storefront Web Chat');
    expect(created.public_token).toMatch(/^ch_pub_[a-f0-9]{32}$/);
    expect(created.has_identity_secret).toBe(true);
    expect(created.allowed_origins).toEqual(['https://shop.example.com']);
    expect(created.widget_settings.primary_color).toBe('#0f766e');
    expect(created.widget_settings.position).toBe('left');
    // Secrets must NEVER appear in API response
    expect('config' in (created as unknown as Record<string, unknown>)).toBe(false);
    expect('identity_secret_encrypted' in (created as unknown as Record<string, unknown>)).toBe(
      false,
    );
    expect(JSON.stringify(createRes.body)).not.toContain('super-secret-value-never-returned');

    // Verify raw Mongo document stored config encrypted, not plaintext
    const rawDoc = await connection
      .collection('channels')
      .findOne({ public_token: created.public_token });
    expect(rawDoc).toBeTruthy();
    expect(JSON.stringify(rawDoc)).not.toContain('super-secret-value-never-returned');
    expect((rawDoc?.config as { _encrypted?: string })?._encrypted).toMatch(/^v1:/);

    // 2. List with filters and get by ID
    const listRes = await request(app.getHttpServer())
      .get('/api/v1/channels?type=web_chat&is_active=true')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect((listRes.body as ApiSuccess<ChannelResponse[]>).data.map((c) => c.id)).toContain(
      created.id,
    );

    const getRes = await request(app.getHttpServer())
      .get(`/api/v1/channels/${created.id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect((getRes.body as ApiSuccess<ChannelResponse>).data.id).toBe(created.id);

    // 3. Origin check & lookup via active public token
    const resolvedBefore = await channelsService.findActiveByPublicToken(created.public_token);
    expect(resolvedBefore?.id).toBe(created.id);
    expect(channelsService.isOriginAllowed(resolvedBefore!, 'https://shop.example.com')).toBe(true);
    expect(channelsService.isOriginAllowed(resolvedBefore!, 'https://evil.example.com')).toBe(
      false,
    );

    // 4. Update channel widget_settings and allowed_origins
    const updateRes = await request(app.getHttpServer())
      .patch(`/api/v1/channels/${created.id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        name: 'Storefront Live Chat',
        allowed_origins: ['https://shop.example.com', 'https://help.example.com'],
        widget_settings: {
          greeting: 'Welcome back!',
          locale_default: 'en',
        },
      })
      .expect(200);
    const updated = (updateRes.body as ApiSuccess<ChannelResponse>).data;
    expect(updated.name).toBe('Storefront Live Chat');
    expect(updated.allowed_origins).toEqual([
      'https://shop.example.com',
      'https://help.example.com',
    ]);
    expect(updated.widget_settings.primary_color).toBe('#0f766e');
    expect(updated.widget_settings.greeting).toBe('Welcome back!');
    expect(updated.widget_settings.locale_default).toBe('en');

    // 5. Rotate public token -> invalidates old token immediately
    const rotateTokenRes = await request(app.getHttpServer())
      .post(`/api/v1/channels/${created.id}/rotate-token`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    const rotatedToken = (rotateTokenRes.body as ApiSuccess<RotateChannelTokenResponse>).data;
    expect(rotatedToken.public_token).toMatch(/^ch_pub_[a-f0-9]{32}$/);
    expect(rotatedToken.public_token).not.toBe(created.public_token);

    expect(await channelsService.findActiveByPublicToken(created.public_token)).toBeNull();
    expect((await channelsService.findActiveByPublicToken(rotatedToken.public_token))?.id).toBe(
      created.id,
    );

    // 6. Rotate identity secret -> returned ONCE, decryptable internally, never returned on GET
    const rotateSecretRes = await request(app.getHttpServer())
      .post(`/api/v1/channels/${created.id}/rotate-identity-secret`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    const rotatedSecret = (rotateSecretRes.body as ApiSuccess<RotateIdentitySecretResponse>).data;
    expect(rotatedSecret.identity_secret).toMatch(/^ch_sec_[a-f0-9]{48}$/);

    const latestEntity = await channelsService.getChannelById(created.id);
    expect(channelsService.decryptIdentitySecret(latestEntity)).toBe(rotatedSecret.identity_secret);

    const getAfterSecret = await request(app.getHttpServer())
      .get(`/api/v1/channels/${created.id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect(JSON.stringify(getAfterSecret.body)).not.toContain(rotatedSecret.identity_secret);

    // 7. Embed snippet reflects rotated public token & settings
    const snippetRes = await request(app.getHttpServer())
      .get(`/api/v1/channels/${created.id}/embed-snippet`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    const snippetData = (snippetRes.body as ApiSuccess<ChannelEmbedSnippetResponse>).data;
    expect(snippetData.public_token).toBe(rotatedToken.public_token);
    expect(snippetData.script_url).toBe('https://chat.example.com/widget/v1/loader.js');
    expect(snippetData.snippet).toContain(`channel_token: "${rotatedToken.public_token}"`);
    expect(snippetData.snippet).toContain('locale: "en"');
    expect(snippetData.snippet).toContain('position: "left"');
    expect(snippetData.snippet).toContain(
      '<script async src="https://chat.example.com/widget/v1/loader.js"></script>',
    );

    // 8. Soft delete channel -> 404 afterwards and token invalidated
    await request(app.getHttpServer())
      .delete(`/api/v1/channels/${created.id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);

    await request(app.getHttpServer())
      .get(`/api/v1/channels/${created.id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(404);
    expect(await channelsService.findActiveByPublicToken(rotatedToken.public_token)).toBeNull();

    // 9. Audit logs recorded all lifecycle actions and never contain plaintext secrets
    await new Promise((resolve) => setTimeout(resolve, 150));
    const audits = await connection
      .collection('audit_logs')
      .find({ entity_type: 'channel' })
      .toArray();
    const actions = audits.map((doc) => doc.action as string);
    expect(actions).toEqual(
      expect.arrayContaining([
        'channel.created',
        'channel.updated',
        'channel.public_token_rotated',
        'channel.identity_secret_rotated',
        'channel.deleted',
      ]),
    );
    expect(JSON.stringify(audits)).not.toContain(rotatedSecret.identity_secret);
    expect(JSON.stringify(audits)).not.toContain('super-secret-value-never-returned');
  });
});
