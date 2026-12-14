import { randomBytes } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type {
  AuthTokensResponse,
  ChannelResponse,
  ContactResponse,
  MarkTicketReadResponse,
  TeamResponse,
  TicketMessageResponse,
  TicketResponse,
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
import { MessagesService } from '../application/messages.service';

interface ApiSuccess<T, M = { request_id: string }> {
  success: true;
  data: T;
  error: null;
  meta: M;
}

describe('FR-TKT-004, FR-TKT-005, FR-TKT-012 & T1.4.1..T1.4.4 Messages, notes, mentions, counters & receipts suite', () => {
  jest.setTimeout(60_000);

  let mongo: TestMongoContext;
  let app: INestApplication<App>;
  let restoreEnv: () => void;
  let messagesService: MessagesService;

  let adminToken: string;
  let agentId: string;
  let colleagueId: string;
  let teamId: string;
  let channelId: string;
  let contactId: string;

  beforeAll(async () => {
    mongo = await startTestMongoReplSet();
    const prevEnv: Record<string, string | undefined> = {};
    const nextEnv: Record<string, string> = {
      NODE_ENV: 'test',
      PORT: '4000',
      API_PUBLIC_URL: 'http://localhost:4000',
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

    const noopMail: MailPort = { send: () => Promise.resolve() };
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(MAIL_PORT)
      .useValue(noopMail)
      .compile();

    app = moduleRef.createNestApplication();
    configureApplication(app);
    await app.init();

    messagesService = moduleRef.get<MessagesService>(MessagesService);
    const userRepo = moduleRef.get<UserRepository>(USER_REPOSITORY);
    const hasher = moduleRef.get<PasswordHasherService>(PasswordHasherService);
    const pw = await hasher.hash('StrongPass123!');

    const admin = await userRepo.create({
      email: 'admin@messages.test',
      fullName: 'Msg Admin',
      passwordHash: pw,
      role: 'admin',
      status: 'active',
    });
    const colleague = await userRepo.create({
      email: 'colleague@messages.test',
      fullName: 'Billing Lead',
      passwordHash: pw,
      role: 'agent',
      status: 'active',
    });
    agentId = admin.id;
    colleagueId = colleague.id;

    const loginRes = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ email: 'admin@messages.test', password: 'StrongPass123!' })
      .expect(200);
    adminToken = (loginRes.body as ApiSuccess<AuthTokensResponse>).data.access_token;

    const teamRes = await request(app.getHttpServer())
      .post('/api/v1/teams')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ name: 'Msg Support Team' })
      .expect(201);
    teamId = (teamRes.body as ApiSuccess<TeamResponse>).data.id;

    const chRes = await request(app.getHttpServer())
      .post('/api/v1/channels')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        name: 'Msg Chat',
        allowed_origins: ['https://shop.example.com'],
        default_team_id: teamId,
      })
      .expect(201);
    channelId = (chRes.body as ApiSuccess<ChannelResponse>).data.id;

    const contactRes = await request(app.getHttpServer())
      .post('/api/v1/contacts')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ name: 'Customer A', email: 'custa@example.com' })
      .expect(201);
    contactId = (contactRes.body as ApiSuccess<ContactResponse>).data.id;
  });

  afterAll(async () => {
    await app?.close();
    await mongo?.cleanup();
    restoreEnv?.();
  });

  it('enforces idempotent sends, isolates internal notes from customer audience, sets first_response_at once, and supports read receipts + after_id gap recovery', async () => {
    // 1. Visitor creates ticket via first message
    const firstSend = await messagesService.sendMessageAsContact({
      contactId,
      channelId,
      content: 'Hello, my order is delayed.',
      clientMessageId: 'visitor-msg-1',
    });
    const ticketId = firstSend.ticket.id;
    expect(firstSend.ticket.status).toBe('new');
    expect(firstSend.ticket.firstResponseAt).toBeNull();
    expect(firstSend.ticket.messageCount).toBe(1);
    expect(firstSend.ticket.unreadAgentCount).toBe(1);

    // 2. Agent posts an internal note with @mention -> MUST NOT set first_response_at or leak to customer
    const noteRes = await request(app.getHttpServer())
      .post(`/api/v1/tickets/${ticketId}/messages`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        type: 'note',
        content: `Internal check for @[Billing Lead](${colleagueId})`,
        client_message_id: 'agent-note-1',
      })
      .expect(201);
    const noteMsg = (noteRes.body as ApiSuccess<TicketMessageResponse>).data;
    expect(noteMsg.is_internal).toBe(true);
    expect(noteMsg.mention_user_ids).toEqual([colleagueId]);

    const afterNoteTicket = await request(app.getHttpServer())
      .get(`/api/v1/tickets/${ticketId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    const afterNote = (afterNoteTicket.body as ApiSuccess<TicketResponse>).data;
    expect(afterNote.first_response_at).toBeNull();
    expect(afterNote.status).toBe('new');
    expect(afterNote.message_count).toBe(1);
    expect(afterNote.unread_contact_count).toBe(0);

    // Customer audience NEVER sees the internal note
    const customerHistory = await messagesService.listMessagesForContact(contactId, ticketId, {
      limit: 50,
    });
    expect(customerHistory.items.some((m) => m.isInternal)).toBe(false);
    expect(customerHistory.items).toHaveLength(1);

    // 3. Agent sends first public reply -> 201, transitions new->open, sets first_response_at
    const replyRes = await request(app.getHttpServer())
      .post(`/api/v1/tickets/${ticketId}/messages`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        type: 'text',
        content: 'Hi! Let me check your shipment now.',
        client_message_id: 'agent-reply-1',
      })
      .expect(201);
    const replyMsg = (replyRes.body as ApiSuccess<TicketMessageResponse>).data;
    expect(replyMsg.is_internal).toBe(false);
    expect(replyMsg.sender_id).toBe(agentId);

    // Repeat with same client_message_id -> 200 OK with exact original message ID
    const dupRes = await request(app.getHttpServer())
      .post(`/api/v1/tickets/${ticketId}/messages`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        type: 'text',
        content: 'Hi! Let me check your shipment now.',
        client_message_id: 'agent-reply-1',
      })
      .expect(200);
    expect((dupRes.body as ApiSuccess<TicketMessageResponse>).data.id).toBe(replyMsg.id);

    const afterReplyTicket = (
      (
        await request(app.getHttpServer())
          .get(`/api/v1/tickets/${ticketId}`)
          .set('Authorization', `Bearer ${adminToken}`)
          .expect(200)
      ).body as ApiSuccess<TicketResponse>
    ).data;
    expect(afterReplyTicket.status).toBe('open');
    expect(afterReplyTicket.first_response_at).not.toBeNull();
    expect(afterReplyTicket.message_count).toBe(2);
    expect(afterReplyTicket.unread_contact_count).toBe(1);

    // 4. Delivery status transitions: sent -> delivered -> read
    const deliveredIds = await messagesService.markMessagesDelivered(ticketId, [replyMsg.id]);
    expect(deliveredIds).toEqual([replyMsg.id]);

    const readByContact = await messagesService.markReadByContact(contactId, ticketId, replyMsg.id);
    expect(readByContact.marked_count).toBe(1);

    // Agent marks customer message as read via REST POST /tickets/:id/read
    const agentReadRes = await request(app.getHttpServer())
      .post(`/api/v1/tickets/${ticketId}/read`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ up_to_message_id: firstSend.message.id })
      .expect(200);
    const agentRead = (agentReadRes.body as ApiSuccess<MarkTicketReadResponse>).data;
    expect(agentRead.marked_count).toBe(1);
    expect(agentRead.unread_count).toBe(0);

    // 5. Gap recovery with after_id & cursor pagination
    const afterFirstRes = await request(app.getHttpServer())
      .get(`/api/v1/tickets/${ticketId}/messages?after_id=${firstSend.message.id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    const afterFirstMsgs = (afterFirstRes.body as ApiSuccess<TicketMessageResponse[]>).data;
    expect(afterFirstMsgs.map((m) => m.id)).toEqual([noteMsg.id, replyMsg.id]);
    expect(afterFirstMsgs[1]!.delivery_status).toBe('read');
    expect(afterFirstMsgs[1]!.read_at).not.toBeNull();

    // include_internal=false excludes internal note for agent view too
    const publicOnlyRes = await request(app.getHttpServer())
      .get(`/api/v1/tickets/${ticketId}/messages?include_internal=false`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect((publicOnlyRes.body as ApiSuccess<TicketMessageResponse[]>).data).toHaveLength(2);
  });

  it('maintains accurate denormalized counters under concurrent sends and handles auto-reopen / closed follow-up', async () => {
    const freshContactRes = await request(app.getHttpServer())
      .post('/api/v1/contacts')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ name: 'Customer B', email: 'custb@example.com' })
      .expect(201);
    const contactBId = (freshContactRes.body as ApiSuccess<ContactResponse>).data.id;

    const init = await messagesService.sendMessageAsContact({
      contactId: contactBId,
      channelId,
      content: 'Concurrency test start',
      clientMessageId: 'conc-start-1',
    });
    const ticketId = init.ticket.id;

    // 10 parallel public messages from agent
    await Promise.all(
      Array.from({ length: 10 }, (_, idx) =>
        request(app.getHttpServer())
          .post(`/api/v1/tickets/${ticketId}/messages`)
          .set('Authorization', `Bearer ${adminToken}`)
          .send({
            type: 'text',
            content: `Concurrent reply #${idx + 1}`,
            client_message_id: `conc-agent-${idx + 1}`,
          })
          .expect(201),
      ),
    );

    const afterConcurrent = (
      (
        await request(app.getHttpServer())
          .get(`/api/v1/tickets/${ticketId}`)
          .set('Authorization', `Bearer ${adminToken}`)
          .expect(200)
      ).body as ApiSuccess<TicketResponse>
    ).data;
    expect(afterConcurrent.message_count).toBe(11);
    expect(afterConcurrent.unread_contact_count).toBe(10);
    expect(afterConcurrent.first_response_at).not.toBeNull();

    // Resolve ticket -> customer reply auto-reopens (resolved -> open)
    await request(app.getHttpServer())
      .post(`/api/v1/tickets/${ticketId}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'resolved' })
      .expect(200);

    const reopened = await messagesService.sendMessageAsContact({
      contactId: contactBId,
      channelId,
      ticketId,
      content: 'Wait, I have another question!',
      clientMessageId: 'reopen-msg-1',
    });
    expect(reopened.ticket.id).toBe(ticketId);
    expect(reopened.ticket.status).toBe('open');
    expect(reopened.ticket.resolvedAt).toBeNull();

    // Resolve & close ticket -> customer reply creates a NEW ticket with related_ticket_id
    await request(app.getHttpServer())
      .post(`/api/v1/tickets/${ticketId}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'resolved' })
      .expect(200);
    await request(app.getHttpServer())
      .post(`/api/v1/tickets/${ticketId}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'closed' })
      .expect(200);

    const followUp = await messagesService.sendMessageAsContact({
      contactId: contactBId,
      channelId,
      ticketId,
      content: 'Following up after close',
      clientMessageId: 'followup-msg-1',
    });
    expect(followUp.ticket.id).not.toBe(ticketId);
    expect(followUp.ticket.relatedTicketId).toBe(ticketId);
    expect(followUp.ticket.status).toBe('new');
  });
});
