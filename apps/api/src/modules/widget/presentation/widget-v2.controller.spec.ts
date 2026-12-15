import { createHmac } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type {
  CategoryResponse,
  ChannelResponse,
  RotateIdentitySecretResponse,
  TeamResponse,
  TicketResponse,
  WidgetMessageResponse,
  WidgetSessionResponse,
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
import { PasswordHasherService } from '../../auth';
import { USER_REPOSITORY, type UserRepository } from '../../users';

interface ApiSuccess<T> {
  success: true;
  data: T;
}

interface ApiFailure {
  success: false;
  error: { code: string; message: string };
}

function hmacSign(secret: string, identifier: string): string {
  return createHmac('sha256', secret).update(identifier.trim(), 'utf8').digest('hex');
}

describe('S2.8 Pre-chat topic routing & S2.9 Widget HMAC identity verification (integration)', () => {
  jest.setTimeout(60_000);

  let mongoCtx: TestMongoContext;
  let app: INestApplication;
  let adminToken: string;

  const server = (): App => app.getHttpServer() as App;

  beforeAll(async () => {
    mongoCtx = await startTestMongoReplSet();
    process.env['NODE_ENV'] = 'test';
    process.env['PORT'] = '4000';
    process.env['MONGODB_URI'] = mongoCtx.uri;
    process.env['MONGODB_DB_NAME'] = mongoCtx.dbName;
    process.env['JWT_ACCESS_SECRET'] = 'test-widget-v2-jwt-secret-at-least-32-chars!!';
    process.env['APP_ENCRYPTION_KEY'] = Buffer.alloc(32, 17).toString('base64');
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
    const userRepo = app.get<UserRepository>(USER_REPOSITORY);
    const passwordHash = await hasher.hash('StrongPassword123!');

    await userRepo.create({
      email: 'admin-v2@kconnect.test',
      fullName: 'Admin V2',
      role: 'admin',
      status: 'active',
      passwordHash,
    });

    const loginRes = await request(server())
      .post('/api/v1/auth/login')
      .send({ email: 'admin-v2@kconnect.test', password: 'StrongPassword123!' })
      .expect(200);
    adminToken = (loginRes.body as ApiSuccess<{ access_token: string }>).data.access_token;
  });

  afterAll(async () => {
    await app?.close();
    await mongoCtx?.cleanup();
  });

  it('S2.8: maps pre-chat topic to category_id, routes to category default_team_id, validates topics, and drops honeypot spam', async () => {
    // 1. Create Billing team & category pointing to Billing team
    const teamRes = await request(server())
      .post('/api/v1/teams')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ name: 'Billing Squad' })
      .expect(201);
    const billingTeam = (teamRes.body as ApiSuccess<TeamResponse>).data;

    const catRes = await request(server())
      .post('/api/v1/categories')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ name: 'Billing', default_team_id: billingTeam.id })
      .expect(201);
    const billingCat = (catRes.body as ApiSuccess<CategoryResponse>).data;

    // 2. Create channel with pre-chat form & topic_category_map
    const chRes = await request(server())
      .post('/api/v1/channels')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        name: 'Pre-chat Storefront',
        allowed_origins: ['https://shop.example.com'],
        widget_settings: {
          pre_chat_form: {
            is_enabled: true,
            fields: [
              { key: 'name', label: 'Name', type: 'text', required: true },
              { key: 'email', label: 'Email', type: 'email', required: true },
              {
                key: 'topic',
                label: 'Topic',
                type: 'select',
                required: true,
                options: ['Billing', 'General'],
              },
            ],
            topic_category_map: {
              Billing: billingCat.id,
            },
          },
        },
      })
      .expect(201);
    const channel = (chRes.body as ApiSuccess<ChannelResponse>).data;
    expect(channel.widget_settings.pre_chat_form.is_enabled).toBe(true);
    expect(channel.widget_settings.pre_chat_form.topic_category_map).toEqual({
      Billing: billingCat.id,
    });

    // 3. Create visitor session
    const sessRes = await request(server())
      .post('/api/v1/widget/sessions')
      .set('Origin', 'https://shop.example.com')
      .send({
        channel_token: channel.public_token,
        visitor_id: 'vis-prechat-0001',
      })
      .expect(200);
    const session = (sessRes.body as ApiSuccess<WidgetSessionResponse>).data;
    expect(session.channel.widget_settings.pre_chat_form.is_enabled).toBe(true);

    // 4. Honeypot on PATCH /widget/contact silently ignores spam
    const honeypotPatch = await request(server())
      .patch('/api/v1/widget/contact')
      .set('Origin', 'https://shop.example.com')
      .set('X-Widget-Session', session.session_token)
      .send({ name: 'SpamBot', email: 'bot@spam.test', website: 'http://spam.test' })
      .expect(200);
    expect((honeypotPatch.body as ApiSuccess<{ name: string | null }>).data.name).toBeNull();

    // 5. Real pre-chat contact submission succeeds
    await request(server())
      .patch('/api/v1/widget/contact')
      .set('Origin', 'https://shop.example.com')
      .set('X-Widget-Session', session.session_token)
      .send({ name: 'Lan Nguyen', email: 'lan@example.com' })
      .expect(200);

    // 6. Invalid topic rejected by server validation
    const invalidTopicRes = await request(server())
      .post('/api/v1/widget/tickets/current/messages')
      .set('Origin', 'https://shop.example.com')
      .set('X-Widget-Session', session.session_token)
      .send({ content: 'Hello', topic: 'InjectedInvalidTopic' })
      .expect(400);
    expect((invalidTopicRes.body as ApiFailure).error.code).toBe('validation_failed');

    // 7. Honeypot message silently dropped without creating a ticket
    const spamMsgRes = await request(server())
      .post('/api/v1/widget/tickets/current/messages')
      .set('Origin', 'https://shop.example.com')
      .set('X-Widget-Session', session.session_token)
      .send({ content: 'Buy cheap pills', topic: 'Billing', website: 'http://bot.local' })
      .expect(201);
    expect((spamMsgRes.body as ApiSuccess<{ ticket: { code: string } }>).data.ticket.code).toBe(
      'KC-000000',
    );

    // 8. Valid message with topic='Billing' creates ticket classified & routed to Billing Squad
    const msgRes = await request(server())
      .post('/api/v1/widget/tickets/current/messages')
      .set('Origin', 'https://shop.example.com')
      .set('X-Widget-Session', session.session_token)
      .send({
        content: 'Please help with my invoice',
        topic: 'Billing',
        client_message_id: 'prechat-msg-1',
      })
      .expect(201);
    const createdTicketId = (
      msgRes.body as ApiSuccess<{ message: WidgetMessageResponse; ticket: { id: string } }>
    ).data.ticket.id;

    const detailRes = await request(server())
      .get(`/api/v1/tickets/${createdTicketId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    const ticketDetail = (detailRes.body as ApiSuccess<TicketResponse>).data;
    expect(ticketDetail.category_id).toBe(billingCat.id);
    expect(ticketDetail.team_id).toBe(billingTeam.id);
  });

  it('S2.9: verifies HMAC-SHA256 identity, isolates unsigned impersonators, and invalidates old HMAC on secret rotation', async () => {
    // 1. Create channel requiring identity verification
    const chRes = await request(server())
      .post('/api/v1/channels')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        name: 'Verified Portal',
        allowed_origins: ['https://portal.example.com'],
        is_identity_verification_required: true,
      })
      .expect(201);
    const channel = (chRes.body as ApiSuccess<ChannelResponse>).data;
    expect(channel.has_identity_secret).toBe(true);
    expect(JSON.stringify(channel)).not.toContain('identity_secret_encrypted');
    expect(JSON.stringify(channel)).not.toContain('ch_sec_');

    // 2. Rotate identity secret -> shown once, never leaked on GET
    const rotate1 = await request(server())
      .post(`/api/v1/channels/${channel.id}/rotate-identity-secret`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    const secretV1 = (rotate1.body as ApiSuccess<RotateIdentitySecretResponse>).data
      .identity_secret;
    expect(secretV1).toMatch(/^ch_sec_/);

    const getCh = await request(server())
      .get(`/api/v1/channels/${channel.id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect(JSON.stringify(getCh.body)).not.toContain(secretV1);

    // 3. Alice signs in with valid HMAC -> verified contact + sends private message
    const aliceHashV1 = hmacSign(secretV1, 'usr_alice_01');
    const aliceSessRes = await request(server())
      .post('/api/v1/widget/sessions')
      .set('Origin', 'https://portal.example.com')
      .send({
        channel_token: channel.public_token,
        visitor_id: 'vis-alice-browser-1',
        identity: {
          external_id: 'usr_alice_01',
          email: 'alice@portal.test',
          name: 'Alice Verified',
          hash: aliceHashV1,
        },
      })
      .expect(200);
    const aliceSess = (aliceSessRes.body as ApiSuccess<WidgetSessionResponse>).data;
    expect(aliceSess.contact.is_identity_verified).toBe(true);

    await request(server())
      .post('/api/v1/widget/tickets/current/messages')
      .set('Origin', 'https://portal.example.com')
      .set('X-Widget-Session', aliceSess.session_token)
      .send({ content: 'Secret order #A-777' })
      .expect(201);

    // 4. Alice opens on another browser with valid HMAC -> links to same contact and sees history
    const aliceSecondDevice = await request(server())
      .post('/api/v1/widget/sessions')
      .set('Origin', 'https://portal.example.com')
      .send({
        channel_token: channel.public_token,
        visitor_id: 'vis-alice-browser-2',
        identity: {
          external_id: 'usr_alice_01',
          email: 'alice@portal.test',
          hash: aliceHashV1,
        },
      })
      .expect(200);
    const aliceDevice2 = (aliceSecondDevice.body as ApiSuccess<WidgetSessionResponse>).data;
    expect(aliceDevice2.contact.id).toBe(aliceSess.contact.id);
    expect(aliceDevice2.contact.is_identity_verified).toBe(true);
    expect(aliceDevice2.ticket).not.toBeNull();

    const aliceHistory = await request(server())
      .get('/api/v1/widget/tickets/current')
      .set('Origin', 'https://portal.example.com')
      .set('X-Widget-Session', aliceDevice2.session_token)
      .expect(200);
    expect(
      (aliceHistory.body as ApiSuccess<{ messages: WidgetMessageResponse[] }>).data.messages.map(
        (m) => m.content,
      ),
    ).toContain('Secret order #A-777');

    // 5. Attacker tries to impersonate Alice without valid HMAC -> isolated unverified contact, NO history
    const attackerRes = await request(server())
      .post('/api/v1/widget/sessions')
      .set('Origin', 'https://portal.example.com')
      .send({
        channel_token: channel.public_token,
        visitor_id: 'vis-attacker-99',
        identity: {
          external_id: 'usr_alice_01',
          email: 'alice@portal.test',
          name: 'Impersonator',
          hash: '0000000000000000000000000000000000000000000000000000000000000000',
        },
      })
      .expect(200);
    const attackerSess = (attackerRes.body as ApiSuccess<WidgetSessionResponse>).data;
    expect(attackerSess.contact.is_identity_verified).toBe(false);
    expect(attackerSess.contact.id).not.toBe(aliceSess.contact.id);
    expect(attackerSess.ticket).toBeNull();

    const attackerHistory = await request(server())
      .get('/api/v1/widget/tickets/current')
      .set('Origin', 'https://portal.example.com')
      .set('X-Widget-Session', attackerSess.session_token)
      .expect(200);
    expect(
      (attackerHistory.body as ApiSuccess<{ messages: WidgetMessageResponse[] }>).data.messages,
    ).toHaveLength(0);

    // 6. Rotate secret -> old HMAC is rejected (isolated), new HMAC verifies & restores Alice's history
    const rotate2 = await request(server())
      .post(`/api/v1/channels/${channel.id}/rotate-identity-secret`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    const secretV2 = (rotate2.body as ApiSuccess<RotateIdentitySecretResponse>).data
      .identity_secret;
    expect(secretV2).not.toBe(secretV1);

    const staleHashRes = await request(server())
      .post('/api/v1/widget/sessions')
      .set('Origin', 'https://portal.example.com')
      .send({
        channel_token: channel.public_token,
        visitor_id: 'vis-alice-browser-3',
        identity: { external_id: 'usr_alice_01', hash: aliceHashV1 },
      })
      .expect(200);
    expect(
      (staleHashRes.body as ApiSuccess<WidgetSessionResponse>).data.contact.is_identity_verified,
    ).toBe(false);
    expect((staleHashRes.body as ApiSuccess<WidgetSessionResponse>).data.ticket).toBeNull();

    const freshHashRes = await request(server())
      .post('/api/v1/widget/sessions')
      .set('Origin', 'https://portal.example.com')
      .send({
        channel_token: channel.public_token,
        visitor_id: 'vis-alice-browser-4',
        identity: { external_id: 'usr_alice_01', hash: hmacSign(secretV2, 'usr_alice_01') },
      })
      .expect(200);
    const freshSess = (freshHashRes.body as ApiSuccess<WidgetSessionResponse>).data;
    expect(freshSess.contact.is_identity_verified).toBe(true);
    expect(freshSess.contact.id).toBe(aliceSess.contact.id);
    expect(freshSess.ticket).not.toBeNull();
  });

  it('S4.4 / FR-AUT-005: validates proactive triggers server-side with URL matching, frequency cap, and inactive rejection', async () => {
    const chRes = await request(server())
      .post('/api/v1/channels')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        name: 'Proactive Store',
        allowed_origins: ['https://proactive.example.com'],
        widget_settings: {
          proactive_triggers: [
            {
              id: 'checkout-help',
              name: 'Checkout greeting',
              is_active: true,
              message: 'Need help finishing your order?',
              url_contains: '/checkout',
              delay_seconds: 5,
              returning_visitor_only: false,
              max_impressions_per_visitor: 1,
              cooldown_minutes: 60,
            },
          ],
        },
      })
      .expect(201);
    const channel = (chRes.body as ApiSuccess<ChannelResponse>).data;

    const sessRes = await request(server())
      .post('/api/v1/widget/sessions')
      .set('Origin', 'https://proactive.example.com')
      .send({ channel_token: channel.public_token, visitor_id: 'vis-proactive-1' })
      .expect(200);
    const session = (sessRes.body as ApiSuccess<WidgetSessionResponse>).data;

    // 0. While no agent is online -> rejected with channel_offline
    const offlineRes = await request(server())
      .post('/api/v1/widget/proactive/validate')
      .set('Origin', 'https://proactive.example.com')
      .set('X-Widget-Session', session.session_token)
      .send({ trigger_id: 'checkout-help', page_url: 'https://proactive.example.com/checkout' })
      .expect(200);
    expect(
      (offlineRes.body as ApiSuccess<{ allowed: boolean; reason: string }>).data,
    ).toMatchObject({ allowed: false, reason: 'channel_offline' });

    // Bring an agent online so the channel is live
    await request(server())
      .put('/api/v1/users/me/availability')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ availability: 'online' })
      .expect(200);

    // 1. Unknown trigger rejected
    const unknownRes = await request(server())
      .post('/api/v1/widget/proactive/validate')
      .set('Origin', 'https://proactive.example.com')
      .set('X-Widget-Session', session.session_token)
      .send({ trigger_id: 'does-not-exist', page_url: 'https://proactive.example.com/checkout' })
      .expect(200);
    expect((unknownRes.body as ApiSuccess<{ allowed: boolean }>).data.allowed).toBe(false);

    // 2. URL mismatch rejected
    const mismatchRes = await request(server())
      .post('/api/v1/widget/proactive/validate')
      .set('Origin', 'https://proactive.example.com')
      .set('X-Widget-Session', session.session_token)
      .send({ trigger_id: 'checkout-help', page_url: 'https://proactive.example.com/about' })
      .expect(200);
    expect(
      (mismatchRes.body as ApiSuccess<{ allowed: boolean; reason: string }>).data,
    ).toMatchObject({ allowed: false, reason: 'url_mismatch' });

    // 3. Matching URL allowed once
    const allowedRes = await request(server())
      .post('/api/v1/widget/proactive/validate')
      .set('Origin', 'https://proactive.example.com')
      .set('X-Widget-Session', session.session_token)
      .send({ trigger_id: 'checkout-help', page_url: 'https://proactive.example.com/checkout' })
      .expect(200);
    expect(
      (allowedRes.body as ApiSuccess<{ allowed: boolean; message: string }>).data,
    ).toMatchObject({
      allowed: true,
      message: 'Need help finishing your order?',
    });

    // 4. Second request blocked by max_impressions_per_visitor=1
    const cappedRes = await request(server())
      .post('/api/v1/widget/proactive/validate')
      .set('Origin', 'https://proactive.example.com')
      .set('X-Widget-Session', session.session_token)
      .send({ trigger_id: 'checkout-help', page_url: 'https://proactive.example.com/checkout' })
      .expect(200);
    expect((cappedRes.body as ApiSuccess<{ allowed: boolean; reason: string }>).data).toMatchObject(
      { allowed: false, reason: 'impression_cap_reached' },
    );
  });
});
