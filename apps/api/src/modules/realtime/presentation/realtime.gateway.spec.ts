import { randomBytes } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import type { INestApplication } from '@nestjs/common';
import { liveBoardSchema } from '@kconnect/shared';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { Test } from '@nestjs/testing';
import type {
  AuthTokensResponse,
  ChannelResponse,
  ContactResponse,
  RealtimeAck,
  TeamResponse,
  TicketMessageResponse,
  TicketResponse,
} from '@kconnect/shared';
import { Types } from 'mongoose';
import jwt from 'jsonwebtoken';
import { io, type Socket as ClientSocket } from 'socket.io-client';
import request from 'supertest';
import type { App } from 'supertest/types';
import { AppModule } from '../../../app.module';
import { configureApplication } from '../../../bootstrap.util';
import { signAccessToken } from '../../../common/auth/jwt-token.util';
import { TenantContext } from '../../../common/tenancy/tenant-context.util';
import {
  WorkspacesService,
  WORKSPACE_REPOSITORY,
  type WorkspaceRepository,
} from '../../workspaces';
import { REALTIME_EMITTER, type RealtimeEmitterPort } from '../domain/realtime-emitter.port';
import { signWidgetSessionToken } from '../../../common/auth/widget-session-token.util';
import { DOMAIN_EVENTS } from '../../../common/events/domain-events.constants';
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
  error: null;
  meta: { request_id: string };
}

function waitForEvent<T = unknown>(
  socket: ClientSocket,
  eventName: string,
  timeoutMs = 4000,
): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.off(eventName, handler);
      reject(new Error(`Timed out waiting for event "${eventName}"`));
    }, timeoutMs);
    const handler = (payload: T) => {
      clearTimeout(timer);
      resolve(payload);
    };
    socket.once(eventName, handler);
  });
}

function connectSocket(url: string, opts: Parameters<typeof io>[1]): Promise<ClientSocket> {
  return new Promise((resolve, reject) => {
    const client = io(url, {
      transports: ['websocket'],
      reconnection: false,
      forceNew: true,
      ...opts,
    });
    const timer = setTimeout(() => {
      client.close();
      reject(new Error(`Timed out connecting to ${url}`));
    }, 5000);
    client.once('connect', () => {
      clearTimeout(timer);
      resolve(client);
    });
    client.once('connect_error', (err) => {
      clearTimeout(timer);
      client.close();
      reject(err);
    });
  });
}

describe('NFR-REL-002, NFR-REL-003 & T1.5.1..T1.5.7 Realtime Socket.IO gateways integration suite', () => {
  jest.setTimeout(60_000);

  let mongo: TestMongoContext;
  let app: INestApplication<App>;
  let restoreEnv: () => void;
  let baseUrl: string;
  let jwtSecret: string;

  let adminToken: string;
  let managerToken: string;
  let managerId: string;
  let agentAToken: string;
  let agentBToken: string;
  let agentAId: string;
  let teamAId: string;
  let channelId: string;
  let contact1Id: string;
  let contact2Id: string;

  let ipSeq = 1;
  const nextIp = (): string => `10.60.0.${ipSeq++}`;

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
    jwtSecret = randomBytes(32).toString('hex');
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
      RATE_LIMIT_LOGIN_PER_MIN: '100',
      RATE_LIMIT_GENERAL_PER_MIN: '1000',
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
    await app.listen(0);
    const server = app.getHttpServer() as { address: () => AddressInfo };
    const addr = server.address();
    baseUrl = `http://127.0.0.1:${addr.port}`;

    const userRepo = moduleRef.get<UserRepository>(USER_REPOSITORY);
    const hasher = moduleRef.get<PasswordHasherService>(PasswordHasherService);
    const pw = await hasher.hash('StrongPass123!');

    await userRepo.create({
      email: 'admin@rt.test',
      fullName: 'RT Admin',
      passwordHash: pw,
      role: 'admin',
      status: 'active',
    });
    const manager = await userRepo.create({
      email: 'manager@rt.test',
      fullName: 'RT Manager',
      passwordHash: pw,
      role: 'manager',
      status: 'active',
    });
    managerId = manager.id;
    managerToken = (await loginAs('manager@rt.test', 'StrongPass123!')).access_token;
    const agentA = await userRepo.create({
      email: 'agenta@rt.test',
      fullName: 'RT Agent A',
      passwordHash: pw,
      role: 'agent',
      status: 'active',
    });
    const agentB = await userRepo.create({
      email: 'agentb@rt.test',
      fullName: 'RT Agent B',
      passwordHash: pw,
      role: 'agent',
      status: 'active',
    });
    agentAId = agentA.id;

    adminToken = (await loginAs('admin@rt.test', 'StrongPass123!')).access_token;
    agentAToken = (await loginAs('agenta@rt.test', 'StrongPass123!')).access_token;
    agentBToken = (await loginAs('agentb@rt.test', 'StrongPass123!')).access_token;

    const teamARes = await request(app.getHttpServer())
      .post('/api/v1/teams')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ name: 'RT Support A' })
      .expect(201);
    teamAId = (teamARes.body as ApiSuccess<TeamResponse>).data.id;

    await request(app.getHttpServer())
      .post(`/api/v1/teams/${teamAId}/members`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ user_id: agentA.id, role: 'member' })
      .expect(201);

    // Agent B is NOT in team A (for room isolation tests)
    const teamBRes = await request(app.getHttpServer())
      .post('/api/v1/teams')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ name: 'RT Support B' })
      .expect(201);
    await request(app.getHttpServer())
      .post(`/api/v1/teams/${(teamBRes.body as ApiSuccess<TeamResponse>).data.id}/members`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ user_id: agentB.id, role: 'member' })
      .expect(201);

    const chRes = await request(app.getHttpServer())
      .post('/api/v1/channels')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        name: 'RT Web Chat',
        allowed_origins: ['https://shop.example.com'],
        default_team_id: teamAId,
      })
      .expect(201);
    channelId = (chRes.body as ApiSuccess<ChannelResponse>).data.id;

    const c1Res = await request(app.getHttpServer())
      .post('/api/v1/contacts')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ name: 'Visitor One', email: 'v1@example.com' })
      .expect(201);
    contact1Id = (c1Res.body as ApiSuccess<ContactResponse>).data.id;

    const c2Res = await request(app.getHttpServer())
      .post('/api/v1/contacts')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ name: 'Visitor Two', email: 'v2@example.com' })
      .expect(201);
    contact2Id = (c2Res.body as ApiSuccess<ContactResponse>).data.id;
  });

  afterAll(async () => {
    await app?.close();
    await mongo?.cleanup();
    restoreEnv?.();
  });

  it('isolates the same owner and visitor on two workspaces and ignores forged workspace selectors', async () => {
    const owner = await app.get<UserRepository>(USER_REPOSITORY).create({
      email: 'both@rt.test',
      fullName: 'Owner',
      passwordHash: null,
      role: 'agent',
      status: 'active',
    });
    const origin = 'https://shop.example.com';
    const live: ClientSocket[] = [];
    const emitter = app.get<RealtimeEmitterPort>(REALTIME_EMITTER);
    const fixture = async (slug: string) => {
      const { workspace } = await app
        .get(WorkspacesService)
        .createWorkspaceWithOwner({ name: slug, slug, ownerUserId: owner.id });
      const token = signAccessToken({
        userId: owner.id,
        secret: jwtSecret,
        sid: slug,
        role: 'agent',
        workspaceId: workspace.id,
        workspaceRole: 'owner',
        sessionVersion: owner.sessionVersion,
        ttlSeconds: 120,
      });
      const team = await request(app.getHttpServer())
        .post('/api/v1/teams')
        .set('Authorization', 'Bearer ' + token)
        .send({ name: 'Sales' })
        .expect(201);
      const teamId = (team.body as ApiSuccess<TeamResponse>).data.id;
      await request(app.getHttpServer())
        .post('/api/v1/teams/' + teamId + '/members')
        .set('Authorization', 'Bearer ' + token)
        .send({ user_id: owner.id, role: 'member' })
        .expect(201);
      const created = await request(app.getHttpServer())
        .post('/api/v1/channels')
        .set('Authorization', 'Bearer ' + token)
        .send({ name: slug, allowed_origins: [origin] })
        .expect(201);
      const channel = (created.body as ApiSuccess<ChannelResponse>).data;
      const session = await request(app.getHttpServer())
        .post('/api/v1/widget/sessions')
        .set('Origin', origin)
        .send({ channel_token: channel.public_token, visitor_id: 'same-browser' })
        .expect(200);
      const { session_token, contact } = (
        session.body as ApiSuccess<{ session_token: string; contact: { id: string } }>
      ).data;
      const agent = await connectSocket(baseUrl + '/agent', { auth: { token } });
      live.push(agent);
      return { id: workspace.id, agent, channel, session_token, contact, teamId };
    };
    try {
      const a = await fixture('rt-shop-a');
      const b = await fixture('rt-shop-b');
      expect(a.contact.id).not.toEqual(b.contact.id);
      const widget = await connectSocket(baseUrl + '/widget', {
        auth: { session_token: a.session_token, workspace_id: b.id },
        extraHeaders: { origin },
      });
      live.push(widget);
      await expect(
        connectSocket(baseUrl + '/widget', {
          auth: { session_token: a.session_token, channel_token: b.channel.public_token },
          extraHeaders: { origin },
        }),
      ).rejects.toThrow('unauthenticated');
      const room = 'ws:' + a.id + ':';
      for (const name of ['board', 'user:' + owner.id, 'team:' + a.teamId])
        expect(await emitter.hasConnectedSocketsForRoom('agent', room + name)).toBe(true);
      expect(
        await emitter.hasConnectedSocketsForRoom('widget', room + 'contact:' + a.contact.id),
      ).toBe(true);
      expect(await emitter.hasConnectedSocketsForRoom('agent', 'board')).toBe(false);
      expect(await emitter.hasConnectedSocketsForRoom('agent', room + 'team:' + b.teamId)).toBe(
        false,
      );
      expect(
        await a.agent.timeout(4000).emitWithAck('presence.set', { availability: 'busy' }),
      ).toMatchObject({ ok: true });
      const workspaces = app.get(WorkspacesService);
      expect(await workspaces.hasOnlineMember(a.id)).toBe(false);
      expect(await workspaces.hasOnlineMember(b.id)).toBe(true);
      const leaked: unknown[] = [];
      b.agent.on('ticket.created', (event) => leaked.push(event));
      b.agent.on('notification.created', (event) => leaked.push(event));
      const created = waitForEvent<{ ticket_id: string; code: string }>(a.agent, 'ticket.created');
      const ack = (await widget.timeout(4000).emitWithAck('message.send', {
        content: 'Shop A',
        client_message_id: 'a-001',
      })) as RealtimeAck;
      expect(ack).toMatchObject({ ok: true });
      const { ticket_id, code } = await created;
      expect(await a.agent.timeout(4000).emitWithAck('ticket.join', { ticket_id })).toMatchObject({
        ok: true,
      });
      expect(await b.agent.timeout(4000).emitWithAck('ticket.join', { ticket_id })).toMatchObject({
        ok: false,
        error: { code: 'ticket_not_found' },
      });
      expect(await emitter.hasConnectedSocketsForRoom('agent', room + 'ticket:' + ticket_id)).toBe(
        true,
      );
      const notification = waitForEvent(a.agent, 'notification.created');
      TenantContext.run({ workspaceId: a.id, source: 'event' }, () =>
        app
          .get(EventEmitter2)
          .emit('notification.created', { userId: owner.id, notification: { id: 'only-a' } }),
      );
      await expect(notification).resolves.toEqual({ notification: { id: 'only-a' } });
      const reply = waitForEvent(widget, 'message.created');
      expect(
        await a.agent.timeout(4000).emitWithAck('message.send', {
          ticket_id,
          type: 'text',
          content: 'Reply A',
          client_message_id: 'a-002',
        }),
      ).toMatchObject({ ok: true });
      await expect(reply).resolves.toMatchObject({ message: { content: 'Reply A' } });
      expect(leaked).toEqual([]);
      const widgetB = await connectSocket(baseUrl + '/widget', {
        auth: { session_token: b.session_token },
        extraHeaders: { origin },
      });
      live.push(widgetB);
      const createdB = waitForEvent<{ ticket_id: string; code: string }>(b.agent, 'ticket.created');
      const ackB: unknown = await widgetB
        .timeout(4000)
        .emitWithAck('message.send', { content: 'Shop B', client_message_id: 'a-001' });
      expect(ackB).toMatchObject({ ok: true });
      const ticketB = await createdB;
      expect(ticketB.ticket_id).not.toBe(ticket_id);
      expect(ticketB.code).toBe(code);
      await app
        .get<WorkspaceRepository>(WORKSPACE_REPOSITORY)
        .updateWorkspace(b.id, { status: 'suspended' });
      expect(
        await widgetB
          .timeout(4000)
          .emitWithAck('message.send', { content: 'Paused', client_message_id: 'paused-1' }),
      ).toMatchObject({ ok: false, error: { code: 'workspace_suspended' } });
      expect(
        await a.agent.timeout(4000).emitWithAck('ticket.join', { ticket_id: ticketB.ticket_id }),
      ).toMatchObject({ ok: false, error: { code: 'ticket_not_found' } });
    } finally {
      for (const client of live) client.close();
    }
  });

  it('rejects expired agent tokens and disallowed widget origins during handshake', async () => {
    const supportJwt = jwt.sign(
      {
        sub: agentAId,
        role: 'admin',
        sid: 'support',
        wid: agentAId,
        impersonated_by: agentAId,
        sm: agentAId,
        smv: 1,
        sm_mode: 'elevated',
        wrole: 'admin',
      },
      jwtSecret,
      {
        algorithm: 'HS256',
        expiresIn: 60,
        issuer: 'kconnect-api',
        audience: 'kconnect-dashboard',
      },
    );
    await expect(
      connectSocket(baseUrl + '/agent', { auth: { token: supportJwt } }),
    ).rejects.toThrow('forbidden');

    const expiredJwt = jwt.sign({ sub: agentAId, role: 'agent', sid: 'expired-sid' }, jwtSecret, {
      algorithm: 'HS256',
      expiresIn: -10,
      issuer: 'kconnect-api',
      audience: 'kconnect-dashboard',
    });

    await expect(
      connectSocket(`${baseUrl}/agent`, { auth: { token: expiredJwt } }),
    ).rejects.toThrow('token_expired');

    const widgetToken = signWidgetSessionToken(
      { contactId: contact1Id, channelId, visitorId: 'vis-1' },
      jwtSecret,
    );

    await expect(
      connectSocket(`${baseUrl}/widget`, {
        auth: { session_token: widgetToken },
        extraHeaders: { origin: 'https://evil.example.com' },
      }),
    ).rejects.toThrow('origin_not_allowed');
  });

  it('delivers persist-then-ack messages between widget and agent, enforces room isolation & internal note privacy, and supports reconnect gap recovery', async () => {
    const widgetToken1 = signWidgetSessionToken(
      { contactId: contact1Id, channelId, visitorId: 'vis-1' },
      jwtSecret,
    );
    const widgetToken2 = signWidgetSessionToken(
      { contactId: contact2Id, channelId, visitorId: 'vis-2' },
      jwtSecret,
    );

    const agentASock = await connectSocket(`${baseUrl}/agent`, { auth: { token: agentAToken } });
    const agentBSock = await connectSocket(`${baseUrl}/agent`, { auth: { token: agentBToken } });
    const widget1Sock = await connectSocket(`${baseUrl}/widget`, {
      auth: { session_token: widgetToken1 },
      extraHeaders: { origin: 'https://shop.example.com' },
    });
    const widget2Sock = await connectSocket(`${baseUrl}/widget`, {
      auth: { session_token: widgetToken2 },
      extraHeaders: { origin: 'https://shop.example.com' },
    });

    const widget2Received: unknown[] = [];
    widget2Sock.on('message.created', (payload) => widget2Received.push(payload));

    try {
      // 1. Visitor 1 sends message -> persisted BEFORE ack -> Agent A receives ticket.created & message.created
      const agentTicketCreatedPromise = waitForEvent<{ ticket_id: string; code: string }>(
        agentASock,
        'ticket.created',
      );
      const visitorAck = (await widget1Sock.emitWithAck('message.send', {
        content: 'Hello live support!',
        client_message_id: 'rt-vis-msg-1',
      })) as RealtimeAck<{
        message: TicketMessageResponse;
        ticket: { id: string; code: string; status: string };
      }>;

      expect(visitorAck.ok).toBe(true);
      if (!visitorAck.ok || !visitorAck.data) throw new Error('Expected ok ack');
      const ticketId = visitorAck.data.ticket.id;
      const firstMsgId = visitorAck.data.message.id;

      const createdEvt = await agentTicketCreatedPromise;
      expect(createdEvt.ticket_id).toBe(ticketId);

      // 2. Room isolation: Agent B (not in Team A) CANNOT join Team A's ticket room
      const agentBJoinAck = (await agentBSock.emitWithAck('ticket.join', {
        ticket_id: ticketId,
      })) as RealtimeAck;
      expect(agentBJoinAck.ok).toBe(false);
      if (!agentBJoinAck.ok) {
        expect(agentBJoinAck.error.code).toBe('ticket_not_found');
      }

      // Agent A CAN join Team A's ticket room
      const agentAJoinAck = (await agentASock.emitWithAck('ticket.join', {
        ticket_id: ticketId,
      })) as RealtimeAck<{ last_message_id: string | null }>;
      expect(agentAJoinAck.ok).toBe(true);
      if (agentAJoinAck.ok) {
        expect(agentAJoinAck.data?.last_message_id).toBe(firstMsgId);
      }

      // 3. Agent A sends an INTERNAL NOTE -> Visitor 1 MUST NOT receive it!
      const widget1Events: unknown[] = [];
      widget1Sock.on('message.created', (p) => widget1Events.push(p));

      const noteAck = (await agentASock.emitWithAck('message.send', {
        ticket_id: ticketId,
        type: 'note',
        content: 'Secret internal note',
        client_message_id: 'rt-note-1',
      })) as RealtimeAck<TicketMessageResponse>;
      expect(noteAck.ok).toBe(true);

      // 4. Agent A sends PUBLIC reply -> Visitor 1 receives ONLY the public reply, Visitor 2 receives NOTHING
      const widget1MsgPromise = waitForEvent<{ message: { id: string; content: string } }>(
        widget1Sock,
        'message.created',
      );
      const replyAck = (await agentASock.emitWithAck('message.send', {
        ticket_id: ticketId,
        type: 'text',
        content: 'Hi Visitor One, how can I help?',
        client_message_id: 'rt-reply-1',
      })) as RealtimeAck<TicketMessageResponse>;
      expect(replyAck.ok).toBe(true);

      const deliveredToVisitor1 = await widget1MsgPromise;
      expect(deliveredToVisitor1.message.content).toBe('Hi Visitor One, how can I help?');
      expect(JSON.stringify(widget1Events)).not.toContain('Secret internal note');
      expect(widget2Received).toHaveLength(0);

      // Presence set via socket command -> availability updated
      const presenceAck = (await agentASock.emitWithAck('presence.set', {
        availability: 'busy',
      })) as RealtimeAck;
      expect(presenceAck.ok).toBe(true);

      // 5. Reconnect & REST gap recovery (NFR-REL-003): disconnect Agent A, visitor sends missed message, Agent A reconnects and recovers via after_id
      agentASock.disconnect();
      const missedAck = (await widget1Sock.emitWithAck('message.send', {
        content: 'Message sent while agent disconnected',
        client_message_id: 'rt-missed-1',
      })) as RealtimeAck<{ message: TicketMessageResponse }>;
      expect(missedAck.ok).toBe(true);

      const gapRes = await request(app.getHttpServer())
        .get(`/api/v1/tickets/${ticketId}/messages?after_id=${firstMsgId}`)
        .set('Authorization', `Bearer ${agentAToken}`)
        .expect(200);
      const recovered = (gapRes.body as ApiSuccess<TicketMessageResponse[]>).data;
      expect(recovered.some((m) => m.content === 'Message sent while agent disconnected')).toBe(
        true,
      );
    } finally {
      agentASock.close();
      agentBSock.close();
      widget1Sock.close();
      widget2Sock.close();
    }
  });

  it('FR-RPT-005 restricts live supervision, pushes updates and audits versioned take-overs', async () => {
    const server = app.getHttpServer();
    const board = '/api/v1/live/board';
    const manager = 'Bearer ' + managerToken;
    const agent = 'Bearer ' + agentAToken;
    await request(server).get(board).set('Authorization', agent).expect(403);
    await request(server)
      .get(board)
      .set('Authorization', 'Bearer ' + adminToken)
      .expect(200);
    await request(server)
      .get(board + '?view=wrong')
      .set('Authorization', manager)
      .expect(400);
    const supervisor = await connectSocket(baseUrl + '/agent', { auth: { token: managerToken } });
    const ordinary = await connectSocket(baseUrl + '/agent', { auth: { token: agentBToken } });
    const agentBoardEvents: unknown[] = [];
    ordinary.on('board.updated', (payload) => agentBoardEvents.push(payload));
    try {
      const created = await request(server)
        .post('/api/v1/tickets')
        .set('Authorization', manager)
        .send({
          contact_id: contact2Id,
          channel_id: channelId,
          team_id: null,
          subject: 'Live queue check',
          message: 'Need help',
        })
        .expect(201);
      const ticket = (created.body as ApiSuccess<TicketResponse>).data;
      const id = new Types.ObjectId(ticket.id);
      const tickets = mongo.connection.collection('tickets');
      await tickets.updateOne(
        { _id: id },
        { $set: { 'sla.status': 'at_risk', assignee_id: null, queued_at: new Date() } },
      );
      const signal = waitForEvent(supervisor, 'board.updated');
      await app.get(EventEmitter2).emitAsync(DOMAIN_EVENTS.SLA_AT_RISK, {
        ticketId: ticket.id,
        ticketCode: ticket.code,
        teamId: null,
        assigneeId: null,
        status: 'at_risk',
        target: 'resolution',
        dueAt: new Date(),
      });
      await signal;
      const getBoard = async (view: string) => {
        const res = await request(server)
          .get(board + '?view=' + view)
          .set('Authorization', manager)
          .expect(200);
        return liveBoardSchema.parse((res.body as ApiSuccess<unknown>).data);
      };
      const queue = await getBoard('queue');
      expect(queue.totals.queue).toBeGreaterThanOrEqual(1);
      expect(queue.tickets.some((t) => t.id === ticket.id)).toBe(true);
      const risk = await getBoard('at_risk');
      expect(risk.totals.at_risk).toBeGreaterThanOrEqual(1);
      expect(risk.agents.find((a) => a.id === agentAId)).toMatchObject({ full_name: 'RT Agent A' });
      expect(JSON.stringify(risk)).not.toContain('password_hash');
      const row = risk.tickets.find((t) => t.id === ticket.id)!;
      const path = '/api/v1/live/tickets/' + ticket.id + '/assign';
      const body = { assignee_id: managerId, expected_version: row.version };
      await request(server).post(path).set('Authorization', agent).send(body).expect(403);
      await request(server)
        .post(path)
        .set('Authorization', manager)
        .send({ assignee_id: managerId })
        .expect(400);
      const changed = waitForEvent(supervisor, 'board.updated');
      await request(server).post(path).set('Authorization', manager).send(body).expect(200);
      await changed;
      await request(server).post(path).set('Authorization', manager).send(body).expect(409);
      const assigned = await getBoard('at_risk');
      expect(assigned.agents.find((a) => a.id === managerId)?.open_ticket_count).toBeGreaterThan(0);
      expect((await getBoard('queue')).tickets.some((t) => t.id === ticket.id)).toBe(false);
      const taken = assigned.tickets.find((t) => t.id === ticket.id)!;
      expect(taken.assignee_id).toBe(managerId);
      await request(server)
        .post(path)
        .set('Authorization', manager)
        .send({ assignee_id: agentAId, expected_version: taken.version })
        .expect(200);
      const audit = await mongo.connection
        .collection('audit_logs')
        .find({ entity_id: ticket.id, action: 'ticket.supervisor_assigned' })
        .toArray();
      expect(audit).toHaveLength(2);
      expect(audit).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            changes: { before: { assignee_id: null }, after: { assignee_id: managerId } },
          }),
        ]),
      );
      expect(agentBoardEvents).toEqual([]);
    } finally {
      supervisor.disconnect();
      ordinary.disconnect();
    }
  });

  it('enforces per-socket rate limits (30 msg / 10s) and disconnects sockets on session.revoked', async () => {
    const agentSock = await connectSocket(`${baseUrl}/agent`, { auth: { token: agentAToken } });
    const widgetToken = signWidgetSessionToken(
      { contactId: contact2Id, channelId, visitorId: 'vis-rate' },
      jwtSecret,
    );
    const widgetSock = await connectSocket(`${baseUrl}/widget`, {
      auth: { session_token: widgetToken },
      extraHeaders: { origin: 'https://shop.example.com' },
    });

    try {
      // Trigger > 30 messages in < 10s on widget socket -> 31st triggers rate_limited
      let rateLimitedCount = 0;
      for (let i = 0; i < 32; i++) {
        const ack = (await widgetSock.emitWithAck('message.send', {
          content: `Flood msg ${i}`,
          client_message_id: `flood-${i}`,
        })) as RealtimeAck;
        if (!ack.ok && ack.error.code === 'rate_limited') {
          rateLimitedCount++;
        }
      }
      expect(rateLimitedCount).toBeGreaterThanOrEqual(2);

      // Revoke all sessions via REST POST /auth/logout-all -> agent socket gets `session.revoked` and disconnects
      const revokedPromise = waitForEvent<{ reason: string }>(agentSock, 'session.revoked');
      const disconnectPromise = waitForEvent<string>(agentSock, 'disconnect');

      await request(app.getHttpServer())
        .post('/api/v1/auth/logout-all')
        .set('Authorization', `Bearer ${agentAToken}`)
        .expect(200);

      const revokedPayload = await revokedPromise;
      expect(revokedPayload.reason).toBe('logout_all');
      await disconnectPromise;
      expect(agentSock.connected).toBe(false);
    } finally {
      agentSock.close();
      widgetSock.close();
    }
  });
});
