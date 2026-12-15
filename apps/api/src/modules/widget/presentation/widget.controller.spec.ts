import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type {
  AttachmentResponse,
  ChannelResponse,
  TeamResponse,
  WidgetMessageResponse,
  WidgetSessionResponse,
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

interface ApiSuccess<T> {
  success: true;
  data: T;
}

interface ApiFailure {
  success: false;
  error: { code: string; message: string };
}

const PNG_BYTES = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
]);

describe('FR-INT-003 / T1.6.1 & T1.6.5 Widget REST API integration suite', () => {
  jest.setTimeout(60_000);

  let mongoCtx: TestMongoContext;
  let uploadDir: string;
  let app: INestApplication;
  const sentMails: MailMessage[] = [];

  let adminToken: string;
  let channelPublicToken: string;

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
    uploadDir = await mkdtemp(join(tmpdir(), 'kconnect-widget-api-'));

    process.env['NODE_ENV'] = 'test';
    process.env['PORT'] = '4000';
    process.env['MONGODB_URI'] = mongoCtx.uri;
    process.env['MONGODB_DB_NAME'] = mongoCtx.dbName;
    process.env['JWT_ACCESS_SECRET'] = 'test-widget-api-jwt-secret-at-least-32-chars!!';
    process.env['APP_ENCRYPTION_KEY'] = Buffer.alloc(32, 13).toString('base64');
    process.env['UPLOAD_DIR'] = uploadDir;
    process.env['ENABLE_SCHEDULED_JOBS'] = 'false';
    process.env['LOG_LEVEL'] = 'silent';

    const fakeMail: MailPort = {
      send: (msg: MailMessage) => {
        sentMails.push(msg);
        return Promise.resolve();
      },
    };

    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(MAIL_PORT)
      .useValue(fakeMail)
      .compile();

    app = moduleRef.createNestApplication();
    configureApplication(app);
    await app.init();

    const userRepo = moduleRef.get<UserRepository>(USER_REPOSITORY);
    const hasher = moduleRef.get(PasswordHasherService);
    const pw = await hasher.hash('StrongPassword123!');

    const admin = await userRepo.create({
      email: 'admin@widget.test',
      fullName: 'Widget Admin',
      passwordHash: pw,
      role: 'admin',
      status: 'active',
    });

    adminToken = await loginAs('admin@widget.test');
    await request(server())
      .put('/api/v1/users/me/availability')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ availability: 'online' })
      .expect(200);

    const teamRes = await request(server())
      .post('/api/v1/teams')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ name: 'Widget Support' })
      .expect(201);
    const teamId = (teamRes.body as ApiSuccess<TeamResponse>).data.id;

    await request(server())
      .post(`/api/v1/teams/${teamId}/members`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ user_id: admin.id, role: 'lead' })
      .expect(201);

    const chRes = await request(server())
      .post('/api/v1/channels')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        name: 'Storefront Chat',
        allowed_origins: ['https://shop.example.com'],
        default_team_id: teamId,
      })
      .expect(201);
    channelPublicToken = (chRes.body as ApiSuccess<ChannelResponse>).data.public_token;
  });

  afterAll(async () => {
    if (app) await app.close();
    if (mongoCtx) await mongoCtx.cleanup();
    if (uploadDir) await rm(uploadDir, { recursive: true, force: true });
  });

  it('rejects disallowed origins with origin_not_allowed and allows exact configured origin', async () => {
    const blocked = await request(server())
      .post('/api/v1/widget/sessions')
      .set('Origin', 'https://evil.example.com')
      .send({
        channel_token: channelPublicToken,
        visitor_id: 'vis_origin_test_01',
      })
      .expect(403);
    expect((blocked.body as ApiFailure).error.code).toBe('origin_not_allowed');

    const allowed = await request(server())
      .post('/api/v1/widget/sessions')
      .set('Origin', 'https://shop.example.com')
      .send({
        channel_token: channelPublicToken,
        visitor_id: 'vis_origin_test_01',
        page: { url: 'https://shop.example.com/checkout' },
        language: 'vi',
      })
      .expect(200);

    expect(allowed.headers['access-control-allow-origin']).toBe('https://shop.example.com');
    expect(allowed.headers['x-widget-min-version']).toBe('1.0.0');

    const data = (allowed.body as ApiSuccess<WidgetSessionResponse>).data;
    expect(data.session_token).toBeTruthy();
    expect(data.channel.is_online).toBe(true);
    expect(data.ticket).toBeNull();
  });

  it('supports visitor messaging, attachment upload, internal note privacy, read receipts, and offline messages with honeypot', async () => {
    const sessRes = await request(server())
      .post('/api/v1/widget/sessions')
      .set('Origin', 'https://shop.example.com')
      .send({
        channel_token: channelPublicToken,
        visitor_id: 'vis_chat_flow_001',
        language: 'en',
      })
      .expect(200);
    const sessionToken = (sessRes.body as ApiSuccess<WidgetSessionResponse>).data.session_token;

    // 1. Visitor uploads PNG via POST /widget/files
    const uploadRes = await request(server())
      .post('/api/v1/widget/files')
      .set('Origin', 'https://shop.example.com')
      .set('X-Widget-Session', sessionToken)
      .attach('file', PNG_BYTES, 'issue.png')
      .expect(201);
    const attachmentId = (uploadRes.body as ApiSuccess<AttachmentResponse>).data.id;

    // 2. Visitor sends message with attachment (creates ticket automatically)
    const sendRes = await request(server())
      .post('/api/v1/widget/tickets/current/messages')
      .set('Origin', 'https://shop.example.com')
      .set('X-Widget-Session', sessionToken)
      .send({
        content: 'My checkout failed, see attached screenshot',
        attachment_ids: [attachmentId],
        client_message_id: 'w-msg-1',
      })
      .expect(201);
    const createdTicketId = (
      sendRes.body as ApiSuccess<{ ticket: { id: string }; message: WidgetMessageResponse }>
    ).data.ticket.id;

    // 3. Agent posts an internal note + a public reply
    await request(server())
      .post(`/api/v1/tickets/${createdTicketId}/messages`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ type: 'note', content: 'INTERNAL ONLY SECRET', client_message_id: 'a-note-1' })
      .expect(201);

    const agentReply = await request(server())
      .post(`/api/v1/tickets/${createdTicketId}/messages`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        type: 'text',
        content: 'We are looking into your checkout issue right away!',
        client_message_id: 'a-reply-1',
      })
      .expect(201);
    const replyMsgId = (agentReply.body as ApiSuccess<{ id: string }>).data.id;

    // 4. Visitor fetches current messages -> sees public reply, NEVER internal note
    const listRes = await request(server())
      .get('/api/v1/widget/tickets/current/messages')
      .set('Origin', 'https://shop.example.com')
      .set('X-Widget-Session', sessionToken)
      .expect(200);
    const messages = (listRes.body as ApiSuccess<WidgetMessageResponse[]>).data;
    expect(messages).toHaveLength(2);
    expect(JSON.stringify(messages)).not.toContain('INTERNAL ONLY SECRET');

    // 5. Visitor marks agent reply as read
    const readRes = await request(server())
      .post('/api/v1/widget/tickets/current/read')
      .set('Origin', 'https://shop.example.com')
      .set('X-Widget-Session', sessionToken)
      .send({ up_to_message_id: replyMsgId })
      .expect(200);
    expect((readRes.body as ApiSuccess<{ unread_count: number }>).data.unread_count).toBe(0);

    // 6. Honeypot offline submission -> silently accepted, creates NO ticket & sends NO mail
    sentMails.length = 0;
    const honeypotRes = await request(server())
      .post('/api/v1/widget/offline-messages')
      .set('Origin', 'https://shop.example.com')
      .set('X-Widget-Session', sessionToken)
      .send({
        name: 'Spam Bot',
        email: 'bot@spam.test',
        message: 'Buy crypto now',
        website: 'http://spam.test',
      })
      .expect(201);
    expect(
      (honeypotRes.body as ApiSuccess<{ accepted: true; ticket: null }>).data.ticket,
    ).toBeNull();
    expect(sentMails).toHaveLength(0);

    // 7. Legit offline message -> creates ticket + sends confirmation email
    const offlineRes = await request(server())
      .post('/api/v1/widget/offline-messages')
      .set('Origin', 'https://shop.example.com')
      .set('X-Widget-Session', sessionToken)
      .send({
        name: 'Lan Nguyen',
        email: 'lan@example.com',
        message: 'Please follow up tomorrow morning',
      })
      .expect(201);
    expect(
      (offlineRes.body as ApiSuccess<{ accepted: true; ticket: { code: string } | null }>).data
        .ticket?.code,
    ).toMatch(/^KC-/);
    expect(sentMails.some((m) => m.to === 'lan@example.com')).toBe(true);
  });
});
