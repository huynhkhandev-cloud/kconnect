import { randomBytes } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type {
  ChannelResponse,
  InboundEmailWebhookResponse,
  TicketMessageResponse,
} from '@kconnect/shared';
import request from 'supertest';
import type { App } from 'supertest/types';
import { AppModule } from '../../../app.module';
import { configureApplication } from '../../../bootstrap.util';
import { MAIL_PORT, type MailMessage, type MailPort } from '../../../common/mail/mail.port';
import {
  startTestMongoReplSet,
  type TestMongoContext,
} from '../../../../test/helpers/mongo-replset.util';
import { PasswordHasherService } from '../../auth';
import { USER_REPOSITORY, type UserRepository } from '../../users';
import { signEmailWebhookPayload } from '../domain/email-parser.util';

interface ApiSuccess<T> {
  success: true;
  data: T;
}

describe('FR-CHN-003 & S3.2 Email channel integration (threading, outbound, bounce, security)', () => {
  jest.setTimeout(60_000);

  let mongoCtx: TestMongoContext;
  let app: INestApplication;
  let adminToken: string;
  const sentMails: MailMessage[] = [];
  const webhookSecret = 'email-webhook-signing-secret-123456';

  const server = (): App => app.getHttpServer() as App;

  beforeAll(async () => {
    mongoCtx = await startTestMongoReplSet();
    process.env['NODE_ENV'] = 'test';
    process.env['PORT'] = '4000';
    process.env['MONGODB_URI'] = mongoCtx.uri;
    process.env['MONGODB_DB_NAME'] = mongoCtx.dbName;
    process.env['JWT_ACCESS_SECRET'] = randomBytes(32).toString('hex');
    process.env['APP_ENCRYPTION_KEY'] = Buffer.alloc(32, 37).toString('base64');
    process.env['FEATURE_EMAIL_CHANNEL'] = 'true';
    process.env['ENABLE_SCHEDULED_JOBS'] = 'false';
    process.env['LOG_LEVEL'] = 'silent';

    const fakeMail: MailPort = {
      send: (msg: MailMessage) => {
        sentMails.push(msg);
        return Promise.resolve();
      },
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
    const passwordHash = await hasher.hash('StrongEmailPass#2026');

    await userRepo.create({
      email: 'admin-email@kconnect.test',
      fullName: 'Email Admin',
      role: 'admin',
      status: 'active',
      passwordHash,
    });

    const loginRes = await request(server())
      .post('/api/v1/auth/login')
      .send({ email: 'admin-email@kconnect.test', password: 'StrongEmailPass#2026' })
      .expect(200);
    adminToken = (loginRes.body as ApiSuccess<{ access_token: string }>).data.access_token;
  });

  afterAll(async () => {
    delete process.env['FEATURE_EMAIL_CHANNEL'];
    await app?.close();
    await mongoCtx?.cleanup();
  });

  it('encrypts email config, passes connectivity test without leaking secret, threads inbound/outbound replies, sanitizes HTML, and handles bounces & auto-replies', async () => {
    // 1. Create email channel with encrypted config
    const chRes = await request(server())
      .post('/api/v1/channels')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        name: 'Support Inbox Email',
        type: 'email',
        config: {
          inbound_address: 'support@acme.example.com',
          outbound_from: 'support@acme.example.com',
          outbound_name: 'Acme Support',
          webhook_secret: webhookSecret,
        },
      })
      .expect(201);
    const channel = (chRes.body as ApiSuccess<ChannelResponse>).data;
    expect(JSON.stringify(channel)).not.toContain(webhookSecret);

    // 2. Connectivity test succeeds without leaking secret
    const testConn = await request(server())
      .post(`/api/v1/channels/${channel.id}/email/test-connectivity`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect(JSON.stringify(testConn.body)).not.toContain(webhookSecret);
    expect((testConn.body as ApiSuccess<{ ok: boolean }>).data.ok).toBe(true);

    // 3. Unsigned webhook rejected with 403
    const firstPayload = {
      message_id: '<cust-msg-1@mail.example.com>',
      from_email: 'buyer@example.com',
      from_name: 'Minh Buyer',
      to_email: 'support@acme.example.com',
      subject: 'Invoice #404 question',
      html: '<p>Please check invoice #404</p><script>alert(1)</script>',
      references: [],
      is_bounce: false,
    };
    await request(server())
      .post(`/api/v1/channels/email/inbound/${channel.public_token}`)
      .send(firstPayload)
      .expect(403);

    // 4. Signed inbound email creates ticket & strips XSS <script>
    const sig1 = signEmailWebhookPayload(webhookSecret, JSON.stringify(firstPayload));
    const inbound1 = await request(server())
      .post(`/api/v1/channels/email/inbound/${channel.public_token}`)
      .set('X-KConnect-Email-Signature', sig1)
      .send(firstPayload)
      .expect(200);
    const created = (inbound1.body as ApiSuccess<InboundEmailWebhookResponse>).data;
    expect(created.status).toBe('ticket_created');
    expect(created.ticket_id).toBeTruthy();
    expect(created.ticket_code).toMatch(/^KC-/);

    // Duplicate delivery is safely deduped
    const dupRes = await request(server())
      .post(`/api/v1/channels/email/inbound/${channel.public_token}`)
      .set('X-KConnect-Email-Signature', sig1)
      .send(firstPayload)
      .expect(200);
    expect((dupRes.body as ApiSuccess<InboundEmailWebhookResponse>).data.status).toBe('duplicate');

    // Verify stored message stripped <script>
    const msgs1 = await request(server())
      .get(`/api/v1/tickets/${created.ticket_id}/messages`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    const firstStored = (msgs1.body as ApiSuccess<TicketMessageResponse[]>).data[0]!;
    expect(firstStored.content).toContain('Please check invoice #404');
    expect(firstStored.content).not.toContain('alert(1)');

    // 5. Agent replies -> outbound email sent with RFC 5322 Message-ID & In-Reply-To headers
    sentMails.length = 0;
    await request(server())
      .post(`/api/v1/tickets/${created.ticket_id}/messages`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ type: 'text', content: 'We checked invoice #404 and updated it.' })
      .expect(201);

    // Allow async event listener to complete mail dispatch
    await new Promise((r) => setTimeout(r, 150));
    expect(sentMails.length).toBe(1);
    const outbound = sentMails[0]!;
    expect(outbound.to).toBe('buyer@example.com');
    expect(outbound.subject).toContain(`[${created.ticket_code}]`);
    expect(outbound.headers?.['In-Reply-To']).toBe('<cust-msg-1@mail.example.com>');
    const agentEmailMessageId = outbound.headers?.['Message-ID'];
    expect(agentEmailMessageId).toMatch(/^<kc\./);

    // 6. Customer replies using In-Reply-To -> threads into SAME ticket!
    const replyPayload = {
      message_id: '<cust-msg-2@mail.example.com>',
      in_reply_to: agentEmailMessageId,
      from_email: 'buyer@example.com',
      to_email: 'support@acme.example.com',
      subject: `Re: [${created.ticket_code}] Invoice #404 question`,
      text: 'Awesome, thank you!\n\nOn Tue wrote:\n> We checked invoice #404',
      references: ['<cust-msg-1@mail.example.com>', agentEmailMessageId!],
      is_bounce: false,
    };
    const sig2 = signEmailWebhookPayload(webhookSecret, JSON.stringify(replyPayload));
    const inbound2 = await request(server())
      .post(`/api/v1/channels/email/inbound/${channel.public_token}`)
      .set('X-KConnect-Email-Signature', sig2)
      .send(replyPayload)
      .expect(200);
    const appended = (inbound2.body as ApiSuccess<InboundEmailWebhookResponse>).data;
    expect(appended.status).toBe('reply_appended');
    expect(appended.ticket_id).toBe(created.ticket_id);

    // 7. Auto-reply is ignored (no ticket created, no reply loop)
    const autoReplyPayload = {
      message_id: '<oof-1@mail.example.com>',
      from_email: 'buyer@example.com',
      to_email: 'support@acme.example.com',
      subject: 'Out of Office: away',
      text: 'I am on vacation',
      headers: { 'Auto-Submitted': 'auto-replied' },
      references: [],
      is_bounce: false,
    };
    const sigAuto = signEmailWebhookPayload(webhookSecret, JSON.stringify(autoReplyPayload));
    const autoRes = await request(server())
      .post(`/api/v1/channels/email/inbound/${channel.public_token}`)
      .set('X-KConnect-Email-Signature', sigAuto)
      .send(autoReplyPayload)
      .expect(200);
    expect((autoRes.body as ApiSuccess<InboundEmailWebhookResponse>).data.status).toBe(
      'ignored_auto_reply',
    );

    // 8. Bounce records an internal note on the matched ticket without creating a new ticket
    const bouncePayload = {
      message_id: '<bounce-1@mail.example.com>',
      in_reply_to: agentEmailMessageId,
      from_email: 'mailer-daemon@mail.example.com',
      to_email: 'support@acme.example.com',
      subject: `Delivery Status Notification (Failure) [${created.ticket_code}]`,
      text: '550 User unknown',
      is_bounce: true,
      bounce_reason: '550 User unknown',
      references: [],
    };
    const sigBounce = signEmailWebhookPayload(webhookSecret, JSON.stringify(bouncePayload));
    const bounceRes = await request(server())
      .post(`/api/v1/channels/email/inbound/${channel.public_token}`)
      .set('X-KConnect-Email-Signature', sigBounce)
      .send(bouncePayload)
      .expect(200);
    const bounceData = (bounceRes.body as ApiSuccess<InboundEmailWebhookResponse>).data;
    expect(bounceData.status).toBe('bounce_recorded');
    expect(bounceData.ticket_id).toBe(created.ticket_id);

    const msgsFinal = await request(server())
      .get(`/api/v1/tickets/${created.ticket_id}/messages?include_internal=true`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    const allMsgs = (msgsFinal.body as ApiSuccess<TicketMessageResponse[]>).data;
    expect(allMsgs.some((m) => m.is_internal && m.content.includes('550 User unknown'))).toBe(true);
  });
});
