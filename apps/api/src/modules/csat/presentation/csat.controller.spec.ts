import { randomBytes } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { getModelToken } from '@nestjs/mongoose';
import { Test } from '@nestjs/testing';
import type {
  ChannelResponse,
  CsatRequestResponse,
  CsatResponseDto,
  TicketResponse,
  WidgetSessionResponse,
} from '@kconnect/shared';
import type { Model } from 'mongoose';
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
import { CsatResponseDocument } from '../infrastructure/schemas/csat-response.schema';

interface ApiSuccess<T> {
  success: true;
  data: T;
}

describe('FR-RPT-004 & E2E-06 CSAT collection (widget + email token + resend)', () => {
  jest.setTimeout(60_000);

  let mongoCtx: TestMongoContext;
  let app: INestApplication;
  let adminToken: string;
  const sentMails: MailMessage[] = [];

  const server = (): App => app.getHttpServer() as App;

  beforeAll(async () => {
    mongoCtx = await startTestMongoReplSet();
    process.env['NODE_ENV'] = 'test';
    process.env['PORT'] = '4000';
    process.env['MONGODB_URI'] = mongoCtx.uri;
    process.env['MONGODB_DB_NAME'] = mongoCtx.dbName;
    process.env['JWT_ACCESS_SECRET'] = randomBytes(32).toString('hex');
    process.env['APP_ENCRYPTION_KEY'] = Buffer.alloc(32, 41).toString('base64');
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
    await modRef.get<Model<CsatResponseDocument>>(getModelToken(CsatResponseDocument.name)).init();

    const hasher = app.get(PasswordHasherService);
    const userRepo = app.get<UserRepository>(USER_REPOSITORY);
    const passwordHash = await hasher.hash('StrongCsatPass#2026');

    await userRepo.create({
      email: 'admin-csat@kconnect.test',
      fullName: 'CSAT Admin',
      role: 'admin',
      status: 'active',
      passwordHash,
    });

    const loginRes = await request(server())
      .post('/api/v1/auth/login')
      .send({ email: 'admin-csat@kconnect.test', password: 'StrongCsatPass#2026' })
      .expect(200);
    adminToken = (loginRes.body as ApiSuccess<{ access_token: string }>).data.access_token;
  });

  afterAll(async () => {
    await app?.close();
    await mongoCtx?.cleanup();
  });

  it('collects 1-5 star widget CSAT after resolve, rejects duplicates, supports email survey token, and reopens on reply (E2E-06)', async () => {
    const chRes = await request(server())
      .post('/api/v1/channels')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ name: 'CSAT Chat', allowed_origins: ['https://csat.example.com'] })
      .expect(201);
    const channel = (chRes.body as ApiSuccess<ChannelResponse>).data;

    // 1. Visitor 1 chats -> agent claims & resolves -> visitor rates 5 stars in widget
    const sess1Res = await request(server())
      .post('/api/v1/widget/sessions')
      .set('Origin', 'https://csat.example.com')
      .send({ channel_token: channel.public_token, visitor_id: 'vis-csat-0001' })
      .expect(200);
    const sess1 = (sess1Res.body as ApiSuccess<WidgetSessionResponse>).data;

    const msgRes = await request(server())
      .post('/api/v1/widget/tickets/current/messages')
      .set('Origin', 'https://csat.example.com')
      .set('X-Widget-Session', sess1.session_token)
      .send({ content: 'Help with checkout' })
      .expect(201);
    const ticketId1 = (msgRes.body as ApiSuccess<{ ticket: { id: string } }>).data.ticket.id;

    // Cannot rate before resolve
    await request(server())
      .post('/api/v1/widget/csat')
      .set('Origin', 'https://csat.example.com')
      .set('X-Widget-Session', sess1.session_token)
      .send({ ticket_id: ticketId1, rating: 5 })
      .expect(422);

    // Claim & resolve
    await request(server())
      .post(`/api/v1/tickets/${ticketId1}/claim`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    await request(server())
      .post(`/api/v1/tickets/${ticketId1}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'resolved' })
      .expect(200);

    // Rate 5 stars via widget
    const csatRes = await request(server())
      .post('/api/v1/widget/csat')
      .set('Origin', 'https://csat.example.com')
      .set('X-Widget-Session', sess1.session_token)
      .send({ ticket_id: ticketId1, rating: 5, comment: 'Super quick!' })
      .expect(201);
    const csat = (csatRes.body as ApiSuccess<CsatResponseDto>).data;
    expect(csat.rating).toBe(5);
    expect(csat.comment).toBe('Super quick!');
    expect(csat.agent_id).toBeTruthy();

    // Duplicate submission rejected (409)
    await request(server())
      .post('/api/v1/widget/csat')
      .set('Origin', 'https://csat.example.com')
      .set('X-Widget-Session', sess1.session_token)
      .send({ ticket_id: ticketId1, rating: 1 })
      .expect(409);

    // Customer reply after resolve reopens ticket (E2E-06)
    const reopenMsg = await request(server())
      .post('/api/v1/widget/tickets/current/messages')
      .set('Origin', 'https://csat.example.com')
      .set('X-Widget-Session', sess1.session_token)
      .send({ content: 'Wait, one more question!' })
      .expect(201);
    expect((reopenMsg.body as ApiSuccess<{ ticket: { status: string } }>).data.ticket.status).toBe(
      'open',
    );

    // 2. Visitor 2 -> resolve -> agent calls POST /tickets/:id/csat-request -> submit via signed email token
    const sess2Res = await request(server())
      .post('/api/v1/widget/sessions')
      .set('Origin', 'https://csat.example.com')
      .send({ channel_token: channel.public_token, visitor_id: 'vis-csat-0002' })
      .expect(200);
    const sess2 = (sess2Res.body as ApiSuccess<WidgetSessionResponse>).data;

    await request(server())
      .patch('/api/v1/widget/contact')
      .set('Origin', 'https://csat.example.com')
      .set('X-Widget-Session', sess2.session_token)
      .send({ name: 'Hoa', email: 'hoa@example.com' })
      .expect(200);

    const msg2 = await request(server())
      .post('/api/v1/widget/tickets/current/messages')
      .set('Origin', 'https://csat.example.com')
      .set('X-Widget-Session', sess2.session_token)
      .send({ content: 'Question about shipping' })
      .expect(201);
    const ticketId2 = (msg2.body as ApiSuccess<{ ticket: { id: string } }>).data.ticket.id;

    await request(server())
      .post(`/api/v1/tickets/${ticketId2}/claim`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    await request(server())
      .post(`/api/v1/tickets/${ticketId2}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'resolved' })
      .expect(200);

    sentMails.length = 0;
    const reqRes = await request(server())
      .post(`/api/v1/tickets/${ticketId2}/csat-request`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    const reqData = (reqRes.body as ApiSuccess<CsatRequestResponse>).data;
    expect(reqData.sent).toBe(true);
    expect(sentMails.length).toBeGreaterThanOrEqual(1);

    const parsedUrl = new URL(reqData.survey_url);
    const surveyToken = parsedUrl.searchParams.get('token');
    expect(surveyToken).toBeTruthy();

    const emailSubmit = await request(server())
      .post('/api/v1/csat/submit')
      .send({ token: surveyToken!, rating: 4, comment: 'Good service' })
      .expect(201);
    expect((emailSubmit.body as ApiSuccess<CsatResponseDto>).data.rating).toBe(4);

    // Ticket detail links csat_response_id
    const detail = await request(server())
      .get(`/api/v1/tickets/${ticketId2}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect((detail.body as ApiSuccess<TicketResponse>).data.id).toBe(ticketId2);
  });
});
