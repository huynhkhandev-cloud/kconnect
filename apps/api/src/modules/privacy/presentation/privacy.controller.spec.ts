import { randomBytes } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { getConnectionToken } from '@nestjs/mongoose';
import { Test } from '@nestjs/testing';
import type {
  AuditLogResponse,
  ChannelResponse,
  ContactDataExportResponse,
  ContactErasureResponse,
  ContactResponse,
  ReportCsatResponse,
  ReportOverviewResponse,
} from '@kconnect/shared';
import { Types, type Connection } from 'mongoose';
import request from 'supertest';
import type { App } from 'supertest/types';
import { AppModule } from '../../../app.module';
import { configureApplication } from '../../../bootstrap.util';
import { STORAGE_PORT, type StoragePort } from '../../../common/storage/storage.port';
import {
  startTestMongoReplSet,
  type TestMongoContext,
} from '../../../../test/helpers/mongo-replset.util';
import { PasswordHasherService } from '../../auth';
import { MessagesService, TicketsService } from '../../tickets';
import { USER_REPOSITORY, type UserRepository } from '../../users';
import { PrivacyRetentionJob } from '../application/privacy-retention.job';
import {
  ANONYMIZED_CONTACT_NAME,
  REDACTED_MESSAGE_CONTENT,
  RETENTION_REDACTED_CONTENT,
} from '../domain/privacy.constants';

interface ApiSuccess<T> {
  success: true;
  data: T;
}

describe('FR-ADM-003 / S3.6 Contact export, erasure, audit logs, and idempotent retention', () => {
  jest.setTimeout(60_000);

  let mongoCtx: TestMongoContext;
  let app: INestApplication;
  let connection: Connection;
  let adminToken: string;
  let managerToken: string;
  let agentToken: string;
  let retentionJob: PrivacyRetentionJob;
  let ticketsService: TicketsService;
  let messagesService: MessagesService;
  const deletedStoragePaths: string[] = [];

  const server = (): App => app.getHttpServer() as App;

  beforeAll(async () => {
    mongoCtx = await startTestMongoReplSet();
    process.env['NODE_ENV'] = 'test';
    process.env['PORT'] = '4000';
    process.env['MONGODB_URI'] = mongoCtx.uri;
    process.env['MONGODB_DB_NAME'] = mongoCtx.dbName;
    process.env['JWT_ACCESS_SECRET'] = randomBytes(32).toString('hex');
    process.env['APP_ENCRYPTION_KEY'] = Buffer.alloc(32, 43).toString('base64');
    process.env['ENABLE_SCHEDULED_JOBS'] = 'false';
    process.env['LOG_LEVEL'] = 'silent';

    const fakeStorage: StoragePort = {
      put: () =>
        Promise.resolve({
          driver: 'local_disk',
          storedName: 'stub.pdf',
          relativePath: '2026/12/stub.pdf',
        }),
      get: () => Promise.reject(new Error('not used')),
      delete: (relativePath: string) => {
        deletedStoragePaths.push(relativePath);
        return Promise.resolve();
      },
      url: (id: string) => `/api/v1/files/${id}`,
      getDiskUsagePercent: () => Promise.resolve(10),
    };

    const modRef = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(STORAGE_PORT)
      .useValue(fakeStorage)
      .compile();

    app = modRef.createNestApplication();
    configureApplication(app);
    await app.init();

    connection = app.get<Connection>(getConnectionToken());
    await connection.asPromise();
    retentionJob = app.get(PrivacyRetentionJob);
    ticketsService = app.get(TicketsService);
    messagesService = app.get(MessagesService);

    const userRepo = app.get<UserRepository>(USER_REPOSITORY);
    const hasher = app.get(PasswordHasherService);
    const pw = await hasher.hash('PrivacyPass123!');

    await userRepo.create({
      email: 'admin-priv@example.com',
      fullName: 'Privacy Admin',
      passwordHash: pw,
      role: 'admin',
      status: 'active',
    });
    await userRepo.create({
      email: 'mgr-priv@example.com',
      fullName: 'Privacy Manager',
      passwordHash: pw,
      role: 'manager',
      status: 'active',
    });
    await userRepo.create({
      email: 'agent-priv@example.com',
      fullName: 'Privacy Agent',
      passwordHash: pw,
      role: 'agent',
      status: 'active',
    });

    const login = async (email: string) => {
      const res = await request(server())
        .post('/api/v1/auth/login')
        .send({ email, password: 'PrivacyPass123!' })
        .expect(200);
      return (res.body as ApiSuccess<{ access_token: string }>).data.access_token;
    };

    adminToken = await login('admin-priv@example.com');
    managerToken = await login('mgr-priv@example.com');
    agentToken = await login('agent-priv@example.com');
  });

  afterAll(async () => {
    await app.close();
    await mongoCtx.cleanup();
  });

  it('exports all personal data, erases PII + attachments while preserving aggregates, and audits both', async () => {
    const db = connection.db;
    if (!db) throw new Error('Mongo DB not connected');

    // Configure DPO email in app_settings (Q7)
    await request(server())
      .put('/api/v1/app-settings/privacy.dpo_contact_email')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ value: 'dpo@kconnect.dev' })
      .expect(200);

    const chRes = await request(server())
      .post('/api/v1/channels')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ name: 'Privacy Chat', allowed_origins: ['https://privacy.example.com'] })
      .expect(201);
    const channelId = (chRes.body as ApiSuccess<ChannelResponse>).data.id;

    const contactRes = await request(server())
      .post('/api/v1/contacts')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        name: 'Nguyen Van A',
        email: 'nguyenvana@example.com',
        phone: '+84901234567',
        notes: 'VIP banking customer',
      })
      .expect(201);
    const contact = (contactRes.body as ApiSuccess<ContactResponse>).data;

    // Non-admins are denied export and erasure
    await request(server())
      .post(`/api/v1/contacts/${contact.id}/export`)
      .set('Authorization', `Bearer ${agentToken}`)
      .expect(403);
    await request(server())
      .delete(`/api/v1/contacts/${contact.id}/personal-data`)
      .set('Authorization', `Bearer ${managerToken}`)
      .expect(403);

    // Create ticket + public message + internal note + attachment + CSAT rating with PII comment
    const created = await ticketsService.createTicketForVisitor({
      contactId: contact.id,
      channelId,
      subject: 'My national ID 0123456789',
      message: 'Hello, my phone is 0901234567 and address is 123 Le Loi',
    });
    const ticketId = created.ticket.id;

    await messagesService.sendMessageAsContact({
      contactId: contact.id,
      channelId,
      ticketId,
      content: 'Second personal message with bank account 99998888',
      clientMessageId: 'priv-c-2',
    });

    await request(server())
      .post(`/api/v1/tickets/${ticketId}/messages`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        type: 'note',
        content: 'Internal agent note — must NOT leak in customer export',
        client_message_id: 'priv-note-1',
      })
      .expect(201);

    await db.collection('attachments').insertOne({
      ticket_id: new Types.ObjectId(ticketId),
      message_id: null,
      original_name: 'passport-scan.pdf',
      stored_name: 'abc.pdf',
      mime_type: 'application/pdf',
      size_bytes: 2048,
      storage_driver: 'local_disk',
      storage_path: '2026/12/passport-abc.pdf',
      sha256: '0'.repeat(64),
      uploaded_by_type: 'contact',
      uploaded_by_id: new Types.ObjectId(contact.id),
      is_scanned: true,
      deleted_at: null,
      created_at: new Date(),
      updated_at: new Date(),
      version: 0,
    });

    await db.collection('csat_responses').insertOne({
      ticket_id: new Types.ObjectId(ticketId),
      contact_id: new Types.ObjectId(contact.id),
      agent_id: null,
      team_id: null,
      rating: 5,
      comment: 'Great service, call me at 0901234567',
      submitted_at: new Date(),
      created_at: new Date(),
      updated_at: new Date(),
      version: 0,
    });

    // 1. Export contact data bundle
    const exportRes = await request(server())
      .post(`/api/v1/contacts/${contact.id}/export`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    const bundle = (exportRes.body as ApiSuccess<ContactDataExportResponse>).data;

    expect(bundle.dpo_contact_email).toBe('dpo@kconnect.dev');
    expect(bundle.contact.email).toBe('nguyenvana@example.com');
    expect(bundle.tickets).toHaveLength(1);
    expect(bundle.messages).toHaveLength(2); // public messages only; internal note excluded!
    expect(bundle.messages.some((m) => m.content.includes('Internal agent note'))).toBe(false);
    expect(bundle.attachments).toHaveLength(1);
    expect(bundle.attachments[0]?.original_name).toBe('passport-scan.pdf');
    expect(bundle.csat_responses).toHaveLength(1);
    expect(bundle.csat_responses[0]?.rating).toBe(5);

    // 2. Erase personal data
    deletedStoragePaths.length = 0;
    const eraseRes = await request(server())
      .delete(`/api/v1/contacts/${contact.id}/personal-data`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    const erased = (eraseRes.body as ApiSuccess<ContactErasureResponse>).data;

    expect(erased.contact_id).toBe(contact.id);
    expect(erased.tickets_affected).toBe(1);
    expect(erased.messages_redacted).toBe(3); // 2 public + 1 note on ticket
    expect(erased.attachments_removed).toBe(1);
    expect(erased.csat_comments_redacted).toBe(1);
    expect(deletedStoragePaths).toContain('2026/12/passport-abc.pdf');

    // Verify ZERO personal data remains in DB
    const contactAfter = await db
      .collection('contacts')
      .findOne({ _id: new Types.ObjectId(contact.id) });
    expect(contactAfter?.name).toBe(ANONYMIZED_CONTACT_NAME);
    expect(contactAfter?.email).toBeNull();
    expect(contactAfter?.phone).toBeNull();
    expect(contactAfter?.notes).toBe('');

    const msgsAfter = await db
      .collection('ticket_messages')
      .find({ ticket_id: new Types.ObjectId(ticketId) })
      .toArray();
    for (const msg of msgsAfter) {
      expect(msg.content).toBe(REDACTED_MESSAGE_CONTENT);
    }

    // Verify aggregate reports STILL preserve the ticket volume & 5-star CSAT rating!
    const overviewRes = await request(server())
      .get('/api/v1/reports/overview')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect(
      (overviewRes.body as ApiSuccess<ReportOverviewResponse>).data.totals.created,
    ).toBeGreaterThanOrEqual(1);

    const csatRes = await request(server())
      .get('/api/v1/reports/csat')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    const csatReport = (csatRes.body as ApiSuccess<ReportCsatResponse>).data;
    expect(csatReport.summary.total_responses).toBe(1);
    expect(csatReport.summary.average_rating).toBe(5);
    expect(csatReport.recent_comments).toHaveLength(0); // comment redacted!

    // Verify both export & erasure are recorded in immutable audit_logs
    await new Promise((r) => setTimeout(r, 150));
    const auditRes = await request(server())
      .get(`/api/v1/audit-logs?entity_id=${contact.id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    const actions = (auditRes.body as ApiSuccess<AuditLogResponse[]>).data.map((a) => a.action);
    expect(actions).toContain('contact.data_exported');
    expect(actions).toContain('contact.personal_data_erased');
  });

  it('executes configurable retention sweep idempotently across closed tickets, anonymous visitors, notifications, and automation runs', async () => {
    const db = connection.db;
    if (!db) throw new Error('Mongo DB not connected');

    const now = new Date('2028-06-01T00:00:00.000Z');
    const oldClosedAt = new Date('2025-01-01T00:00:00.000Z'); // > 24 months before `now`
    const oldAnonSeenAt = new Date('2028-01-01T00:00:00.000Z'); // > 90 days before `now`
    const recentAnonSeenAt = new Date('2028-05-20T00:00:00.000Z'); // < 90 days before `now`

    const oldTicketId = new Types.ObjectId();
    await db.collection('tickets').insertOne({
      _id: oldTicketId,
      code: 'KC-2025-9999',
      subject: 'Ancient closed ticket',
      channel_id: new Types.ObjectId(),
      channel_type: 'web_chat',
      contact_id: new Types.ObjectId(),
      status: 'closed',
      priority: 'normal',
      last_message_at: oldClosedAt,
      last_message_preview: 'Old customer secret',
      closed_at: oldClosedAt,
      deleted_at: null,
      created_at: oldClosedAt,
      updated_at: oldClosedAt,
      version: 0,
    });
    await db.collection('ticket_messages').insertOne({
      ticket_id: oldTicketId,
      sender_type: 'contact',
      sender_id: null,
      type: 'text',
      content: 'Old customer secret',
      is_internal: false,
      deleted_at: null,
      created_at: oldClosedAt,
      updated_at: oldClosedAt,
      version: 0,
    });

    const staleAnonId = new Types.ObjectId();
    const freshAnonId = new Types.ObjectId();
    await db.collection('contacts').insertMany([
      {
        _id: staleAnonId,
        external_id: null,
        name: null,
        email: null,
        phone: null,
        visitor_ids: ['vis-stale'],
        ticket_count: 0,
        last_seen_at: oldAnonSeenAt,
        deleted_at: null,
        created_at: oldAnonSeenAt,
        updated_at: oldAnonSeenAt,
        version: 0,
      },
      {
        _id: freshAnonId,
        external_id: null,
        name: null,
        email: null,
        phone: null,
        visitor_ids: ['vis-fresh'],
        ticket_count: 0,
        last_seen_at: recentAnonSeenAt,
        deleted_at: null,
        created_at: recentAnonSeenAt,
        updated_at: recentAnonSeenAt,
        version: 0,
      },
    ]);

    await db.collection('notifications').insertOne({
      user_id: new Types.ObjectId(),
      type: 'new_message',
      ticket_id: null,
      payload: {},
      is_read: true,
      created_at: oldAnonSeenAt,
      updated_at: oldAnonSeenAt,
      version: 0,
    });

    await db.collection('automation_runs').insertOne({
      rule_id: new Types.ObjectId(),
      ticket_id: oldTicketId,
      trigger: 'ticket_created',
      status: 'succeeded',
      created_at: oldAnonSeenAt,
      updated_at: oldAnonSeenAt,
      version: 0,
    });

    // First sweep: redacts old ticket message and purges stale anon contact, notification, automation run
    const firstRun = await retentionJob.runOnce(now);
    expect(firstRun).not.toBeNull();
    expect(firstRun?.tickets_redacted).toBe(1);
    expect(firstRun?.messages_redacted).toBe(1);
    expect(firstRun?.anonymous_contacts_purged).toBe(1);
    expect(firstRun?.notifications_purged).toBe(1);
    expect(firstRun?.automation_runs_purged).toBe(1);

    const redactedMsg = await db.collection('ticket_messages').findOne({ ticket_id: oldTicketId });
    expect(redactedMsg?.content).toBe(RETENTION_REDACTED_CONTENT);
    expect(await db.collection('contacts').findOne({ _id: staleAnonId })).toBeNull();
    expect(await db.collection('contacts').findOne({ _id: freshAnonId })).not.toBeNull();

    // Second sweep immediately after: 100% idempotent (0 changes!)
    const secondRun = await retentionJob.runOnce(now);
    expect(secondRun).toMatchObject({
      tickets_redacted: 0,
      messages_redacted: 0,
      attachments_removed: 0,
      anonymous_contacts_purged: 0,
      notifications_purged: 0,
      automation_runs_purged: 0,
    });
  });
});
