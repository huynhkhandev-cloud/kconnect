import { EventEmitter2 } from '@nestjs/event-emitter';
import { createChannelRequestSchema, inboundEmailWebhookRequestSchema } from '@kconnect/shared';
import { WorkspaceJobRunner } from '../../../common/jobs/workspace-job-runner.service';
import { MAIL_PORT, type MailMessage } from '../../../common/mail/mail.port';
import { OutboxService } from '../../../infrastructure/outbox/outbox.service';
import { OutboxRelayJob } from '../../../infrastructure/outbox/outbox-relay.job';
import { ChannelsService } from '../../channels';
import { EmailChannelAdapter, signEmailWebhookPayload } from '../../email-channel';
import { NotificationsService, EmailDebounceService } from '../../notifications';
import { randomBytes } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { Types } from 'mongoose';
import {
  startTestMongoReplSet,
  type TestMongoContext,
} from '../../../../test/helpers/mongo-replset.util';
import { AppModule } from '../../../app.module';
import { JOB_LOCK_PORT, type JobLockPort } from '../../../common/jobs/job-lock.port';
import { TenantContext } from '../../../common/tenancy/tenant-context.util';
import { LoadReconcilerJob } from '../../routing';
import { PrivacyRetentionJob } from '../../privacy';
import { USER_REPOSITORY, type UserRepository } from '../../users';
import { WorkspacesService } from '../application/workspaces.service';
import { WORKSPACE_REPOSITORY, type WorkspaceRepository } from '../domain/workspace.repository';

describe('Workspace background processing', () => {
  jest.setTimeout(60000);
  const sent: MailMessage[] = [];
  let db: TestMongoContext;
  let app: INestApplication;
  let owner: string;
  let a: string;
  let b: string;
  let repo: WorkspaceRepository;
  const before = { ...process.env };
  beforeAll(async () => {
    db = await startTestMongoReplSet();
    Object.assign(process.env, {
      NODE_ENV: 'test',
      MONGODB_URI: db.uri,
      MONGODB_DB_NAME: db.dbName,
      JWT_ACCESS_SECRET: randomBytes(32).toString('hex'),
      APP_ENCRYPTION_KEY: randomBytes(32).toString('base64'),
      FEATURE_EMAIL_CHANNEL: 'true',
      FEATURE_MULTI_TENANT: 'true',
      ENABLE_SCHEDULED_JOBS: 'false',
    });
    const testing = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(MAIL_PORT)
      .useValue({
        send: (message: MailMessage) => {
          sent.push(message);
          return Promise.resolve();
        },
      })
      .compile();
    app = testing.createNestApplication({ logger: false });
    await app.init();
    repo = app.get(WORKSPACE_REPOSITORY);
    owner = (
      await app.get<UserRepository>(USER_REPOSITORY).create({
        fullName: 'Jobs Owner',
        email: 'owner@jobs.test',
        role: 'agent',
        status: 'active',
        passwordHash: null,
      })
    ).id;
    const workspace = async (slug: string) =>
      (
        await app
          .get(WorkspacesService)
          .createWorkspaceWithOwner({ name: slug, slug, ownerUserId: owner })
      ).workspace.id;
    a = await workspace('jobs-a');
    b = await workspace('jobs-b');
  });
  afterAll(async () => {
    await app?.close();
    await db?.cleanup();
    process.env = before;
  });

  it('skips only the locked workspace and reconciles each member load independently', async () => {
    const locks = app.get<JobLockPort>(JOB_LOCK_PORT);
    const job = app.get(LoadReconcilerJob);
    const member = async (id: string) =>
      (await repo.findMemberByWorkspaceAndUser(id, owner))?.openTicketCount;
    const tickets = db.connection.collection('tickets');
    for (const workspaceId of [a, b, b])
      await tickets.insertOne({
        workspace_id: new Types.ObjectId(workspaceId),
        status: 'open',
        code: new Types.ObjectId().toHexString(),
        assignee_id: new Types.ObjectId(owner),
        deleted_at: null,
      });
    const name = 'ws:' + a + ':routing_load_reconciler';
    expect(await locks.acquire(name, 'other-runner', 60000)).toBe(true);
    try {
      const result = await job.runOnce();
      expect(result.checkedUsers).toBe(1);
      expect(await member(a)).toBe(0);
      expect(await member(b)).toBe(2);
    } finally {
      await locks.release(name, 'other-runner');
    }
    expect((await job.runOnce()).checkedUsers).toBe(2);
    expect(await member(a)).toBe(1);
    expect(await member(b)).toBe(2);
    expect((await job.runOnce()).drifts).toEqual([]);
    expect(TenantContext.get()).toBeUndefined();
  });

  it('retains records in the locked workspace during a privacy sweep', async () => {
    const notifications = db.connection.collection('notifications');
    for (const id of [a, b])
      await notifications.insertOne({
        workspace_id: new Types.ObjectId(id),
        created_at: new Date(0),
      });
    const locks = app.get<JobLockPort>(JOB_LOCK_PORT);
    const name = 'ws:' + a + ':job:privacy_retention';
    expect(await locks.acquire(name, 'other-runner', 60000)).toBe(true);
    try {
      const result = await app.get(PrivacyRetentionJob).runOnce();
      expect(result?.notifications_purged).toBe(1);
      expect(await notifications.countDocuments({ workspace_id: new Types.ObjectId(a) })).toBe(1);
      expect(await notifications.countDocuments({ workspace_id: new Types.ObjectId(b) })).toBe(0);
    } finally {
      await locks.release(name, 'other-runner');
    }
  });

  const actor = () => ({
    id: owner,
    role: 'admin' as const,
    sid: 'test',
    permissions: [],
    teamMemberships: [],
  });
  const inWorkspace = <T>(workspaceId: string, work: () => Promise<T>) =>
    TenantContext.run({ workspaceId, source: 'job' }, work);
  const secret = randomBytes(32).toString('hex');
  const channel = async (workspaceId: string) =>
    inWorkspace(workspaceId, () =>
      app.get(ChannelsService).createChannel(
        actor(),
        createChannelRequestSchema.parse({
          name: 'Inbox',
          type: 'email',
          config: {
            inbound_address: 'reply-' + workspaceId + '@example.com',
            outbound_from: workspaceId + '@example.com',
            webhook_secret: secret,
          },
        }),
        { ip: null, requestId: null, userAgent: null },
      ),
    );

  it('excludes overlapping ticks, releases failed leases and continues with other workspaces', async () => {
    const runner = app.get(WorkspaceJobRunner);
    const visited: string[] = [];
    const name = 'test_overlap';
    await expect(
      runner.run(name, 60000, async () => {
        const id = TenantContext.requireWorkspaceId();
        visited.push(id);
        expect(await runner.run(name, 60000, () => Promise.resolve(id))).toEqual([]);
        if (id === a) throw new Error('workspace unavailable');
      }),
    ).rejects.toThrow(AggregateError);
    expect(visited.sort()).toEqual([a, b].sort());
    const retry = await runner.run(name, 60000, () =>
      Promise.resolve(TenantContext.requireWorkspaceId()),
    );
    expect(retry.sort()).toEqual([a, b].sort());
    expect(TenantContext.get()).toBeUndefined();
  });

  it('reserves and adjusts load on the intended membership only', async () => {
    const users = app.get<UserRepository>(USER_REPOSITORY);
    const initialB = (await repo.findMemberByWorkspaceAndUser(b, owner))?.openTicketCount;
    await inWorkspace(a, async () => {
      await users.setOpenTicketCount(owner, 0);
      const reserved = await users.reserveLeastLoadedAgent([owner], new Date(), {
        ignorePresenceAndCapacity: true,
      });
      expect(reserved?.openTicketCount).toBe(1);
      await users.adjustOpenTicketCount(owner, -1);
    });
    expect((await repo.findMemberByWorkspaceAndUser(a, owner))?.openTicketCount).toBe(0);
    expect((await repo.findMemberByWorkspaceAndUser(b, owner))?.openTicketCount).toBe(initialB);
    expect((await users.findById(owner))?.openTicketCount).toBe(0);
  });

  it('deduplicates signed inbound mail and assigns ticket codes within the channel workspace', async () => {
    const adapter = app.get(EmailChannelAdapter);
    const channels = await Promise.all([channel(a), channel(b)]);
    const payload = inboundEmailWebhookRequestSchema.parse({
      message_id: '<mail-1@customer.example.com>',
      from_email: 'buyer@example.com',
      to_email: 'inbox@example.com',
      subject: 'Shared subject',
      text: 'Help me',
    });
    const receive = (publicToken: string) =>
      adapter.receiveInbound(publicToken, payload, {
        'x-kconnect-email-signature': signEmailWebhookPayload(secret, JSON.stringify(payload)),
      });
    const first = await receive(channels[0].publicToken);
    const second = await receive(channels[1].publicToken);
    expect([first.status, second.status]).toEqual(['ticket_created', 'ticket_created']);
    expect(first.ticket_id).not.toBe(second.ticket_id);
    expect(first.ticket_code).toEqual(second.ticket_code);
    expect(await receive(channels[0].publicToken)).toMatchObject({
      status: 'duplicate',
      ticket_id: first.ticket_id,
    });
    for (const id of [a, b]) {
      expect(
        await db.connection
          .collection('contacts')
          .countDocuments({ workspace_id: new Types.ObjectId(id), email: 'buyer@example.com' }),
      ).toBe(1);
    }
    expect(TenantContext.get()).toBeUndefined();
  });

  it('uses membership, preferences, sender address and debounce window of each workspace', async () => {
    const service = app.get(NotificationsService);
    const dispatcher = app.get(EmailDebounceService);
    const foreign = await app.get<UserRepository>(USER_REPOSITORY).create({
      fullName: 'Foreign manager',
      email: 'elsewhere@example.com',
      role: 'manager',
      status: 'active',
      passwordHash: null,
    });
    const ticketId = new Types.ObjectId().toHexString();
    const notify = (userId: string) =>
      service.createForUser({ ticketId, userId, type: 'mention', payload: {} });
    const dispatch = () =>
      dispatcher.dispatchIfAllowed({
        ticketId,
        recipientEmail: 'owner@jobs.test',
        template: 'mention',
        locale: 'vi',
        vars: { recipientName: 'Owner', ticketCode: 'KC-1' },
      });
    for (const id of [a, b])
      await inWorkspace(id, async () => {
        if (!(await app.get(ChannelsService).listChannels({ type: 'email' })).length)
          await channel(id);
        await service.updatePreferencesForUser(actor(), {
          preferences: { mention: { in_app: id === b } },
        });
        expect(await notify(foreign.id)).toBeNull();
        expect(await service.isChannelEnabled(foreign.id, 'mention', 'email')).toBe(false);
        expect(await dispatch()).toBe(true);
        expect(await dispatch()).toBe(false);
        expect(sent.at(-1)).toMatchObject({
          from: id + '@example.com',
          replyTo: 'reply-' + id + '@example.com',
        });
      });
    expect(await inWorkspace(a, () => notify(owner))).toBeNull();
    expect(await inWorkspace(b, () => notify(owner))).toMatchObject({ userId: owner });
    expect(
      await db.connection.collection('notifications').countDocuments({
        workspace_id: new Types.ObjectId(b),
        user_id: new Types.ObjectId(owner),
      }),
    ).toBe(1);
  });

  it('relays events with equal ids to listeners inside distinct workspaces', async () => {
    const relay = app.get(OutboxRelayJob);
    const queue = app.get(OutboxService);
    const visited: string[] = [];
    app.get(EventEmitter2).on('jobs.test', () => visited.push(TenantContext.requireWorkspaceId()));
    for (const workspaceId of [a, b])
      await inWorkspace(workspaceId, async () => {
        const input = { eventId: 'shared', eventName: 'jobs.test', payload: {} };
        expect((await queue.enqueue(input)).created).toBe(true);
        expect((await queue.enqueue(input)).created).toBe(false);
      });
    expect(await relay.runOnce()).toEqual({ published: 2, failed: 0 });
    expect(visited.sort()).toEqual([a, b].sort());
  });
});
