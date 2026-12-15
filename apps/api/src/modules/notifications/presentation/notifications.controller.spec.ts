import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type {
  ChannelResponse,
  ContactResponse,
  NotificationPreferencesResponse,
  NotificationResponse,
  TeamResponse,
  UnreadCountResponse,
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
import { MessagesService, TicketsService } from '../../tickets';
import { USER_REPOSITORY, type UserRepository } from '../../users';

interface ApiSuccess<T> {
  success: true;
  data: T;
}

describe('FR-NTF-001 & FR-NTF-002 / S1.11 Notifications API, event listeners, and debounced email', () => {
  jest.setTimeout(60_000);

  let mongoCtx: TestMongoContext;
  let app: INestApplication;
  const sentMails: MailMessage[] = [];

  let adminToken: string;
  let agentAToken: string;
  let agentBToken: string;
  let agentAId: string;
  let agentBId: string;
  let channelId: string;
  let contactId: string;
  let ticketId: string;
  let messagesService: MessagesService;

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
    process.env['JWT_ACCESS_SECRET'] = 'test-notif-jwt-secret-must-be-at-least-32-chars!!';
    process.env['APP_ENCRYPTION_KEY'] = Buffer.alloc(32, 12).toString('base64');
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

    messagesService = moduleRef.get(MessagesService);
    const ticketsService = moduleRef.get(TicketsService);
    const userRepo = moduleRef.get<UserRepository>(USER_REPOSITORY);
    const hasher = moduleRef.get(PasswordHasherService);
    const pw = await hasher.hash('StrongPassword123!');

    await userRepo.create({
      email: 'admin@notif.test',
      fullName: 'Notif Admin',
      passwordHash: pw,
      role: 'admin',
      status: 'active',
    });
    const agentA = await userRepo.create({
      email: 'agenta@notif.test',
      fullName: 'Agent A Offline',
      passwordHash: pw,
      role: 'agent',
      status: 'active',
    });
    const agentB = await userRepo.create({
      email: 'agentb@notif.test',
      fullName: 'Agent B Online',
      passwordHash: pw,
      role: 'agent',
      status: 'active',
    });
    agentAId = agentA.id;
    agentBId = agentB.id;

    adminToken = await loginAs('admin@notif.test');
    agentAToken = await loginAs('agenta@notif.test');
    agentBToken = await loginAs('agentb@notif.test');

    // Keep Agent A offline, set Agent B online
    await request(server())
      .put('/api/v1/users/me/availability')
      .set('Authorization', `Bearer ${agentBToken}`)
      .send({ availability: 'online' })
      .expect(200);

    const teamRes = await request(server())
      .post('/api/v1/teams')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ name: 'Notif Team' })
      .expect(201);
    const teamId = (teamRes.body as ApiSuccess<TeamResponse>).data.id;

    await request(server())
      .put(`/api/v1/teams/${teamId}/members`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        members: [
          { user_id: agentAId, role: 'member' },
          { user_id: agentBId, role: 'member' },
        ],
      })
      .expect(200);

    const chRes = await request(server())
      .post('/api/v1/channels')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        name: 'Notif Web Chat',
        allowed_origins: ['https://shop.example.com'],
        default_team_id: teamId,
      })
      .expect(201);
    channelId = (chRes.body as ApiSuccess<ChannelResponse>).data.id;

    const cRes = await request(server())
      .post('/api/v1/contacts')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ name: 'Customer One', email: 'customer@notif.test' })
      .expect(201);
    contactId = (cRes.body as ApiSuccess<ContactResponse>).data.id;

    const created = await ticketsService.createTicketForVisitor({
      contactId,
      channelId,
      message: 'Need help with order',
    });
    ticketId = created.ticket.id;
  });

  afterAll(async () => {
    if (app) await app.close();
    if (mongoCtx) await mongoCtx.cleanup();
  });

  it('creates in-app notifications on assignment, mentions, and customer replies, debounces offline emails, and tracks unread count', async () => {
    sentMails.length = 0;

    // 1. Admin assigns ticket to offline Agent A -> in-app notification + 1 offline email
    await request(server())
      .post(`/api/v1/tickets/${ticketId}/assign`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ assignee_id: agentAId })
      .expect(200);

    // Give async listeners a tick to flush
    await new Promise((r) => setTimeout(r, 150));

    // 2. Customer sends 2 rapid replies on ticket -> 2 in-app notifications for Agent A,
    //    but email to Agent A for same ticket is DEBOUNCED (still 1 email total!)
    await messagesService.sendMessageAsContact({
      contactId,
      channelId,
      ticketId,
      content: 'Follow-up question 1',
      clientMessageId: 'notif-c-1',
    });
    await messagesService.sendMessageAsContact({
      contactId,
      channelId,
      ticketId,
      content: 'Follow-up question 2',
      clientMessageId: 'notif-c-2',
    });

    // 3. Agent A mentions online Agent B in internal note -> in-app notification for Agent B, NO email (Agent B is online)
    await request(server())
      .post(`/api/v1/tickets/${ticketId}/messages`)
      .set('Authorization', `Bearer ${agentAToken}`)
      .send({
        type: 'note',
        content: `Can you check @[Agent B](${agentBId})?`,
        client_message_id: 'notif-note-1',
      })
      .expect(201);

    await new Promise((r) => setTimeout(r, 200));

    // Check Agent A unread count (1 assigned + 2 customer messages = 3)
    const countA = await request(server())
      .get('/api/v1/notifications/unread-count')
      .set('Authorization', `Bearer ${agentAToken}`)
      .expect(200);
    expect((countA.body as ApiSuccess<UnreadCountResponse>).data.unread_count).toBe(3);

    // Check Agent A received exactly 1 debounced email (not 3!)
    const emailsToA = sentMails.filter((m) => m.to === 'agenta@notif.test');
    expect(emailsToA).toHaveLength(1);

    // Check Agent B received 1 mention notification & 0 emails (since Agent B is online)
    const listB = await request(server())
      .get('/api/v1/notifications')
      .set('Authorization', `Bearer ${agentBToken}`)
      .expect(200);
    const itemsB = (listB.body as ApiSuccess<NotificationResponse[]>).data;
    expect(itemsB).toHaveLength(1);
    expect(itemsB[0]?.type).toBe('mention');
    expect(sentMails.filter((m) => m.to === 'agentb@notif.test')).toHaveLength(0);

    // Mark single notification read for Agent A -> unread drops from 3 to 2
    const listA = await request(server())
      .get('/api/v1/notifications?is_read=false')
      .set('Authorization', `Bearer ${agentAToken}`)
      .expect(200);
    const firstId = (listA.body as ApiSuccess<NotificationResponse[]>).data[0]?.id;
    expect(firstId).toBeDefined();

    const readOne = await request(server())
      .post('/api/v1/notifications/read')
      .set('Authorization', `Bearer ${agentAToken}`)
      .send({ ids: [firstId] })
      .expect(200);
    expect(
      (readOne.body as ApiSuccess<{ marked_count: number; unread_count: number }>).data,
    ).toEqual({
      marked_count: 1,
      unread_count: 2,
    });

    // Mark all read for Agent A -> unread drops to 0
    const readAll = await request(server())
      .post('/api/v1/notifications/read')
      .set('Authorization', `Bearer ${agentAToken}`)
      .send({ all: true })
      .expect(200);
    expect(
      (readAll.body as ApiSuccess<{ marked_count: number; unread_count: number }>).data,
    ).toEqual({
      marked_count: 2,
      unread_count: 0,
    });
  });

  it('honours per-type and per-channel notification preferences (FR-NTF-004 / S3.5)', async () => {
    // 1. Default preferences are enabled for new_message
    const defaultPrefsRes = await request(server())
      .get('/api/v1/notifications/preferences')
      .set('Authorization', `Bearer ${agentAToken}`)
      .expect(200);
    const defaultPrefs = (defaultPrefsRes.body as ApiSuccess<NotificationPreferencesResponse>).data;
    expect(defaultPrefs.preferences.new_message).toEqual({
      in_app: true,
      browser: true,
      email: true,
    });

    // 2. Disable both in_app and email for new_message and mention on Agent A
    const updatedPrefsRes = await request(server())
      .put('/api/v1/notifications/preferences')
      .set('Authorization', `Bearer ${agentAToken}`)
      .send({
        preferences: {
          new_message: { in_app: false, email: false },
          mention: { in_app: false, email: false },
        },
      })
      .expect(200);
    const updatedPrefs = (updatedPrefsRes.body as ApiSuccess<NotificationPreferencesResponse>).data;
    expect(updatedPrefs.preferences.new_message).toEqual({
      in_app: false,
      browser: true,
      email: false,
    });
    expect(updatedPrefs.preferences.mention).toEqual({
      in_app: false,
      browser: true,
      email: false,
    });

    const mailCountBefore = sentMails.filter((m) => m.to === 'agenta@notif.test').length;

    // 3. Trigger a customer message and a mention targeting Agent A -> BOTH must be suppressed
    await messagesService.sendMessageAsContact({
      contactId,
      channelId,
      ticketId,
      content: 'Message while muted',
      clientMessageId: 'notif-muted-c-1',
    });

    await request(server())
      .post(`/api/v1/tickets/${ticketId}/messages`)
      .set('Authorization', `Bearer ${agentBToken}`)
      .send({
        type: 'note',
        content: `Pinging @[Agent A](${agentAId}) while muted`,
        client_message_id: 'notif-muted-note-1',
      })
      .expect(201);

    await new Promise((r) => setTimeout(r, 150));

    const unreadAfterMuted = await request(server())
      .get('/api/v1/notifications/unread-count')
      .set('Authorization', `Bearer ${agentAToken}`)
      .expect(200);
    expect((unreadAfterMuted.body as ApiSuccess<UnreadCountResponse>).data.unread_count).toBe(0);
    expect(sentMails.filter((m) => m.to === 'agenta@notif.test').length).toBe(mailCountBefore);

    // 4. Re-enable in_app for new_message -> next customer message IS delivered
    await request(server())
      .put('/api/v1/notifications/preferences')
      .set('Authorization', `Bearer ${agentAToken}`)
      .send({
        preferences: {
          new_message: { in_app: true },
        },
      })
      .expect(200);

    await messagesService.sendMessageAsContact({
      contactId,
      channelId,
      ticketId,
      content: 'Message after unmuting',
      clientMessageId: 'notif-unmuted-c-1',
    });

    await new Promise((r) => setTimeout(r, 150));

    const unreadAfterUnmute = await request(server())
      .get('/api/v1/notifications/unread-count')
      .set('Authorization', `Bearer ${agentAToken}`)
      .expect(200);
    expect((unreadAfterUnmute.body as ApiSuccess<UnreadCountResponse>).data.unread_count).toBe(1);
  });
});
