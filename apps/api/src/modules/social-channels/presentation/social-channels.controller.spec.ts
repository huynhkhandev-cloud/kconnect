import { randomBytes } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { ChannelResponse, SocialInboundWebhookResponse } from '@kconnect/shared';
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
import {
  FACEBOOK_HTTP_CLIENT,
  ZALO_HTTP_CLIENT,
  type FacebookHttpClient,
  type FacebookOutboundRequest,
  type ZaloHttpClient,
  type ZaloOutboundRequest,
} from '../domain/social-http.port';
import {
  computeFacebookWebhookSignature,
  computeZaloWebhookMac,
} from '../domain/social-webhook.util';

const TEST_ENC_KEY = Buffer.alloc(32, 0x4c).toString('base64');

interface ApiSuccess<T> {
  success: true;
  data: T;
}

describe('S4.6 Zalo OA & Facebook Messenger ChannelAdapter contract tests', () => {
  jest.setTimeout(60_000);

  let mongoCtx: TestMongoContext;
  let app: INestApplication;
  let adminToken: string;
  const zaloSent: ZaloOutboundRequest[] = [];
  const fbSent: FacebookOutboundRequest[] = [];

  async function waitForDelivery(queue: readonly unknown[]) {
    const deadline = Date.now() + 5000;
    while (!queue.length && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    expect(queue).toHaveLength(1);
  }

  const server = (): App => app.getHttpServer() as App;

  beforeAll(async () => {
    mongoCtx = await startTestMongoReplSet();

    process.env.NODE_ENV = 'test';
    process.env.MONGODB_URI = mongoCtx.uri;
    process.env.MONGODB_DB_NAME = mongoCtx.dbName;
    process.env.JWT_ACCESS_SECRET = randomBytes(32).toString('hex');
    process.env.APP_ENCRYPTION_KEY = TEST_ENC_KEY;
    process.env.FEATURE_SOCIAL_CHANNELS = 'true';
    process.env.ENABLE_SCHEDULED_JOBS = 'false';
    process.env.LOG_LEVEL = 'silent';

    const fakeZalo: ZaloHttpClient = {
      sendCustomerServiceMessage: async (req) => {
        zaloSent.push(req);
        return Promise.resolve({ messageId: `z_out_${zaloSent.length}` });
      },
    };

    const fakeFacebook: FacebookHttpClient = {
      sendTextMessage: async (req) => {
        fbSent.push(req);
        return Promise.resolve({ messageId: `fb_out_${fbSent.length}` });
      },
    };

    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(ZALO_HTTP_CLIENT)
      .useValue(fakeZalo)
      .overrideProvider(FACEBOOK_HTTP_CLIENT)
      .useValue(fakeFacebook)
      .compile();

    app = moduleRef.createNestApplication();
    configureApplication(app);
    await app.init();

    const userRepo = app.get<UserRepository>(USER_REPOSITORY);
    const hasher = app.get(PasswordHasherService);
    const passwordHash = await hasher.hash('StrongPass123!');

    await userRepo.create({
      email: 'social-admin@kconnect.test',
      passwordHash,
      fullName: 'Social Admin',
      role: 'admin',
      status: 'active',
    });

    const loginRes = await request(server())
      .post('/api/v1/auth/login')
      .send({ email: 'social-admin@kconnect.test', password: 'StrongPass123!' })
      .expect(200);
    adminToken = (loginRes.body as ApiSuccess<{ access_token: string }>).data.access_token;
  });

  afterAll(async () => {
    if (app) await app.close();
    if (mongoCtx) await mongoCtx.cleanup();
  });

  it('round-trips Zalo OA inbound webhook -> ticket -> agent reply outbound with MAC signature & dedupe', async () => {
    const oaSecret = randomBytes(16).toString('hex');
    const oaToken = randomBytes(20).toString('hex');

    const chRes = await request(server())
      .post('/api/v1/channels')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        name: 'Zalo OA Official',
        type: 'zalo',
        config: {
          app_id: 'zalo_app_01',
          oa_id: 'oa_888',
          oa_secret_key: oaSecret,
          access_token: oaToken,
        },
      })
      .expect(201);
    const channel = (chRes.body as ApiSuccess<ChannelResponse>).data;

    // Connectivity test succeeds with encrypted credentials
    const connRes = await request(server())
      .post(`/api/v1/channels/${channel.id}/zalo/test-connectivity`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect((connRes.body as ApiSuccess<{ ok: boolean }>).data.ok).toBe(true);

    const payload = {
      app_id: 'zalo_app_01',
      event_name: 'user_send_text',
      timestamp: '1734220001000',
      sender: { id: 'z_user_42' },
      recipient: { id: 'oa_888' },
      message: { msg_id: 'zmsg_1001', text: 'Tôi cần hỗ trợ đơn hàng #901' },
    };
    const raw = JSON.stringify(payload);
    const mac = computeZaloWebhookMac('zalo_app_01', raw, payload.timestamp, oaSecret);

    // Invalid MAC rejected
    await request(server())
      .post(`/api/v1/channels/zalo/webhook/${channel.public_token}`)
      .set('X-ZEvent-Signature', 'mac=invalid')
      .send(payload)
      .expect(403);

    // Valid MAC creates ticket
    const inboundRes = await request(server())
      .post(`/api/v1/channels/zalo/webhook/${channel.public_token}`)
      .set('X-ZEvent-Signature', mac)
      .send(payload)
      .expect(200);
    const inbound = (inboundRes.body as ApiSuccess<SocialInboundWebhookResponse>).data;
    expect(inbound.processed_count).toBe(1);
    expect(inbound.items[0]?.status).toBe('ticket_created');
    const ticketId = inbound.items[0]!.ticket_id!;

    // Duplicate delivery is idempotent
    const dupRes = await request(server())
      .post(`/api/v1/channels/zalo/webhook/${channel.public_token}`)
      .set('X-ZEvent-Signature', mac)
      .send(payload)
      .expect(200);
    expect((dupRes.body as ApiSuccess<SocialInboundWebhookResponse>).data.items[0]?.status).toBe(
      'duplicate',
    );

    // Agent reply triggers outbound Zalo CS message via ChannelAdapter listener
    await request(server())
      .post(`/api/v1/tickets/${ticketId}/messages`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ type: 'text', content: 'Chào bạn, shop đã kiểm tra đơn #901.' })
      .expect(201);

    await waitForDelivery(zaloSent);
    expect(zaloSent[0]?.recipientUserId).toBe('z_user_42');
    expect(zaloSent[0]?.text).toContain('#901');
  });

  it('verifies Facebook webhook handshake, validates X-Hub-Signature-256, maps attachments, and delivers agent replies', async () => {
    const appSecret = randomBytes(16).toString('hex');
    const pageToken = randomBytes(20).toString('hex');
    const verifyToken = randomBytes(12).toString('hex');

    const chRes = await request(server())
      .post('/api/v1/channels')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        name: 'KConnect FB Page',
        type: 'facebook',
        config: {
          page_id: 'page_555',
          app_secret: appSecret,
          page_access_token: pageToken,
          verify_token: verifyToken,
        },
      })
      .expect(201);
    const channel = (chRes.body as ApiSuccess<ChannelResponse>).data;

    // Meta GET verification challenge
    const challengeRes = await request(server())
      .get(`/api/v1/channels/facebook/webhook/${channel.public_token}`)
      .query({
        'hub.mode': 'subscribe',
        'hub.verify_token': verifyToken,
        'hub.challenge': 'challenge_xyz_123',
      })
      .expect(200);
    expect(challengeRes.text).toBe('challenge_xyz_123');

    const payload = {
      object: 'page' as const,
      entry: [
        {
          id: 'page_555',
          time: 1734220100,
          messaging: [
            {
              sender: { id: 'psid_777' },
              recipient: { id: 'page_555' },
              message: {
                mid: 'fb_mid_1',
                text: 'Here is my payment screenshot',
                attachments: [
                  {
                    type: 'image',
                    payload: { url: 'https://cdn.example.com/pay.png' },
                  },
                ],
              },
            },
            {
              sender: { id: 'page_555' },
              recipient: { id: 'psid_777' },
              message: { mid: 'fb_mid_echo', text: 'echo', is_echo: true },
            },
          ],
        },
      ],
    };
    const raw = JSON.stringify(payload);
    const sig = computeFacebookWebhookSignature(appSecret, raw);

    // Invalid signature rejected
    await request(server())
      .post(`/api/v1/channels/facebook/webhook/${channel.public_token}`)
      .set('X-Hub-Signature-256', 'sha256=deadbeef')
      .send(payload)
      .expect(403);

    // Valid signature processes user message & ignores echo
    const inboundRes = await request(server())
      .post(`/api/v1/channels/facebook/webhook/${channel.public_token}`)
      .set('X-Hub-Signature-256', sig)
      .send(payload)
      .expect(200);
    const inbound = (inboundRes.body as ApiSuccess<SocialInboundWebhookResponse>).data;
    expect(inbound.processed_count).toBe(1);
    expect(inbound.items[0]?.status).toBe('ticket_created');
    expect(inbound.items[1]?.status).toBe('ignored_echo');

    const ticketId = inbound.items[0]!.ticket_id!;

    // Agent reply delivers via Facebook Graph client within 24h window
    await request(server())
      .post(`/api/v1/tickets/${ticketId}/messages`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ type: 'text', content: 'Thanks! Payment verified.' })
      .expect(201);

    await waitForDelivery(fbSent);
    expect(fbSent[0]?.recipientPsid).toBe('psid_777');
    expect(fbSent[0]?.text).toBe('Thanks! Payment verified.');
  });
});
