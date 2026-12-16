import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type {
  AttachmentResponse,
  ChannelResponse,
  ContactResponse,
  TeamResponse,
  TicketMessageResponse,
} from '@kconnect/shared';
import request from 'supertest';
import type { App } from 'supertest/types';
import { AppModule } from '../../../app.module';
import { configureApplication } from '../../../bootstrap.util';
import { signWidgetSessionToken } from '../../../common/auth/widget-session-token.util';
import { MAIL_PORT, type MailPort } from '../../../common/mail/mail.port';
import {
  startTestMongoReplSet,
  type TestMongoContext,
} from '../../../../test/helpers/mongo-replset.util';
import { Types } from 'mongoose';
import { WorkspacesService } from '../../workspaces';
import { EntitlementService } from '../../billing';
import { AuthService, PasswordHasherService } from '../../auth';
import { MessagesService, TicketsService } from '../../tickets';
import { USER_REPOSITORY, type UserRepository } from '../../users';
import { AttachmentHousekeepingJob } from '../application/attachment-housekeeping.job';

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
const PDF_BYTES = Buffer.from('%PDF-1.7\n1 0 obj\n<< /Type /Catalog >>\nendobj\n');

describe('FR-TKT-006 / E2E-09 & T1.7.1..T1.7.5 Attachments upload/download security suite', () => {
  jest.setTimeout(60_000);

  let mongoCtx: TestMongoContext;
  let uploadDir: string;
  let app: INestApplication;
  let housekeepingJob: AttachmentHousekeepingJob;
  let messagesService: MessagesService;
  let jwtSecret: string;

  let agentAToken: string;
  let agentBToken: string;
  let managerToken: string;
  let contact1Id: string;
  let contact2Id: string;
  let channelId: string;
  let ticket1Id: string;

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
    uploadDir = await mkdtemp(join(tmpdir(), 'kconnect-files-e2e-'));
    jwtSecret = 'test-files-jwt-secret-must-be-at-least-32-chars!!';

    process.env['NODE_ENV'] = 'test';
    process.env['PORT'] = '4000';
    process.env['MONGODB_URI'] = mongoCtx.uri;
    process.env['MONGODB_DB_NAME'] = mongoCtx.dbName;
    process.env['JWT_ACCESS_SECRET'] = jwtSecret;
    process.env['APP_ENCRYPTION_KEY'] = Buffer.alloc(32, 9).toString('base64');
    process.env['UPLOAD_DIR'] = uploadDir;
    process.env['MAX_UPLOAD_BYTES'] = String(10 * 1024 * 1024);
    process.env['ENABLE_SCHEDULED_JOBS'] = 'false';
    process.env['LOG_LEVEL'] = 'silent';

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

    housekeepingJob = moduleRef.get(AttachmentHousekeepingJob);
    messagesService = moduleRef.get(MessagesService);

    const userRepo = moduleRef.get<UserRepository>(USER_REPOSITORY);
    const ticketsService = moduleRef.get(TicketsService);
    const hasher = moduleRef.get(PasswordHasherService);
    const pw = await hasher.hash('StrongPassword123!');

    await userRepo.create({
      email: 'admin@files.test',
      fullName: 'Files Admin',
      passwordHash: pw,
      role: 'admin',
      status: 'active',
    });
    await userRepo.create({
      email: 'manager@files.test',
      fullName: 'Files Manager',
      passwordHash: pw,
      role: 'manager',
      status: 'active',
    });
    const agentA = await userRepo.create({
      email: 'agenta@files.test',
      fullName: 'Files Agent A',
      passwordHash: pw,
      role: 'agent',
      status: 'active',
    });
    const agentB = await userRepo.create({
      email: 'agentb@files.test',
      fullName: 'Files Agent B',
      passwordHash: pw,
      role: 'agent',
      status: 'active',
    });

    const adminToken = await loginAs('admin@files.test');
    agentAToken = await loginAs('agenta@files.test');
    agentBToken = await loginAs('agentb@files.test');
    managerToken = await loginAs('manager@files.test');

    const teamARes = await request(server())
      .post('/api/v1/teams')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ name: 'Files Team A' })
      .expect(201);
    const teamAId = (teamARes.body as ApiSuccess<TeamResponse>).data.id;

    await request(server())
      .post(`/api/v1/teams/${teamAId}/members`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ user_id: agentA.id, role: 'member' })
      .expect(201);

    const teamBRes = await request(server())
      .post('/api/v1/teams')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ name: 'Files Team B' })
      .expect(201);
    const teamBId = (teamBRes.body as ApiSuccess<TeamResponse>).data.id;

    await request(server())
      .post(`/api/v1/teams/${teamBId}/members`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ user_id: agentB.id, role: 'member' })
      .expect(201);

    const chRes = await request(server())
      .post('/api/v1/channels')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        name: 'Files Chat',
        allowed_origins: ['https://shop.example.com'],
        default_team_id: teamAId,
      })
      .expect(201);
    channelId = (chRes.body as ApiSuccess<ChannelResponse>).data.id;

    const c1Res = await request(server())
      .post('/api/v1/contacts')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ name: 'Visitor One', email: 'v1@files.test' })
      .expect(201);
    contact1Id = (c1Res.body as ApiSuccess<ContactResponse>).data.id;

    const c2Res = await request(server())
      .post('/api/v1/contacts')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ name: 'Visitor Two', email: 'v2@files.test' })
      .expect(201);
    contact2Id = (c2Res.body as ApiSuccess<ContactResponse>).data.id;

    const createdTicket = await ticketsService.createTicketForVisitor({
      contactId: contact1Id,
      channelId,
      message: 'Initial ticket for attachment tests',
    });
    ticket1Id = createdTicket.ticket.id;
  });

  afterAll(async () => {
    if (app) {
      await app.close();
    }
    if (mongoCtx) {
      await mongoCtx.cleanup();
    }
    if (uploadDir) {
      await rm(uploadDir, { recursive: true, force: true });
    }
  });

  it('rejects SVG, HTML, spoofed MIME/extension, double extensions, and > 10 MB uploads', async () => {
    // 1. SVG rejected
    const svgRes = await request(server())
      .post('/api/v1/files')
      .set('Authorization', `Bearer ${agentAToken}`)
      .attach('file', Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>'), 'xss.svg')
      .expect(400);
    expect((svgRes.body as ApiFailure).error.code).toBe('invalid_file_type');

    // 2. HTML rejected
    const htmlRes = await request(server())
      .post('/api/v1/files')
      .set('Authorization', `Bearer ${agentAToken}`)
      .attach('file', Buffer.from('<!doctype html><script>alert(1)</script>'), 'index.html')
      .expect(400);
    expect((htmlRes.body as ApiFailure).error.code).toBe('invalid_file_type');

    // 3. Spoofed type: PDF bytes with .png extension
    const spoofRes = await request(server())
      .post('/api/v1/files')
      .set('Authorization', `Bearer ${agentAToken}`)
      .attach('file', PDF_BYTES, 'spoofed.png')
      .expect(400);
    expect((spoofRes.body as ApiFailure).error.code).toBe('invalid_file_type');

    // 4. Dangerous double extension
    const doubleRes = await request(server())
      .post('/api/v1/files')
      .set('Authorization', `Bearer ${agentAToken}`)
      .attach('file', PNG_BYTES, 'exploit.svg.png')
      .expect(400);
    expect((doubleRes.body as ApiFailure).error.code).toBe('invalid_file_type');

    // 5. Oversize (> 10 MB) -> 400 file_too_large
    const bigPdf = Buffer.concat([PDF_BYTES, Buffer.alloc(10 * 1024 * 1024 + 1024, 0x20)]);
    const bigRes = await request(server())
      .post('/api/v1/files')
      .set('Authorization', `Bearer ${agentAToken}`)
      .attach('file', bigPdf, 'oversize.pdf')
      .expect(400);
    expect((bigRes.body as ApiFailure).error.code).toBe('file_too_large');
  });

  it('uploads PNG & PDF, enforces security download headers, links to messages, and blocks IDOR with 404', async () => {
    const widgetToken1 = signWidgetSessionToken(
      { contactId: contact1Id, channelId, visitorId: 'vis-files-1' },
      jwtSecret,
    );
    const widgetToken2 = signWidgetSessionToken(
      { contactId: contact2Id, channelId, visitorId: 'vis-files-2' },
      jwtSecret,
    );

    // Agent A uploads PNG + PDF
    const pngUpload = await request(server())
      .post('/api/v1/files')
      .set('Authorization', `Bearer ${agentAToken}`)
      .attach('file', PNG_BYTES, '../../evil/screen.png')
      .expect(201);
    const pngData = (pngUpload.body as ApiSuccess<AttachmentResponse>).data;
    expect(pngData.original_name).toBe('screen.png');
    expect(pngData.mime_type).toBe('image/png');

    const pdfUpload = await request(server())
      .post('/api/v1/files')
      .set('Authorization', `Bearer ${agentAToken}`)
      .attach('file', PDF_BYTES, 'receipt.pdf')
      .expect(201);
    const pdfData = (pdfUpload.body as ApiSuccess<AttachmentResponse>).data;
    expect(pdfData.mime_type).toBe('application/pdf');

    // Before attaching: Agent B (not owner, not manager) gets 404 IDOR
    await request(server())
      .get(`/api/v1/files/${pdfData.id}`)
      .set('Authorization', `Bearer ${agentBToken}`)
      .expect(404);

    // Attach PNG & PDF to ticket1 via POST /tickets/:id/messages
    const msgRes = await request(server())
      .post(`/api/v1/tickets/${ticket1Id}/messages`)
      .set('Authorization', `Bearer ${agentAToken}`)
      .send({
        type: 'text',
        content: 'Here are the requested documents',
        attachment_ids: [pngData.id, pdfData.id],
        client_message_id: 'file-msg-1',
      })
      .expect(201);
    expect((msgRes.body as ApiSuccess<TicketMessageResponse>).data.attachment_ids).toEqual([
      pngData.id,
      pdfData.id,
    ]);

    // Download PNG as Agent A -> inline + nosniff + sandbox CSP
    const pngDl = await request(server())
      .get(`/api/v1/files/${pngData.id}`)
      .set('Authorization', `Bearer ${agentAToken}`)
      .expect(200);
    expect(pngDl.headers['content-type']).toContain('image/png');
    expect(pngDl.headers['content-disposition']).toBe('inline; filename="screen.png"');
    expect(pngDl.headers['x-content-type-options']).toBe('nosniff');
    expect(pngDl.headers['content-security-policy']).toBe('sandbox');

    // Download PDF as owning visitor (contact 1) -> forced attachment + nosniff + sandbox CSP
    const pdfDl = await request(server())
      .get(`/api/v1/files/${pdfData.id}`)
      .set('X-Widget-Session', widgetToken1)
      .expect(200);
    expect(pdfDl.headers['content-type']).toContain('application/pdf');
    expect(pdfDl.headers['content-disposition']).toBe('attachment; filename="receipt.pdf"');
    expect(pdfDl.headers['x-content-type-options']).toBe('nosniff');
    expect(pdfDl.headers['content-security-policy']).toBe('sandbox');

    // IDOR defence: Agent B (different team) -> 404
    await request(server())
      .get(`/api/v1/files/${pdfData.id}`)
      .set('Authorization', `Bearer ${agentBToken}`)
      .expect(404);

    // IDOR defence: Contact 2 (not ticket owner) -> 404
    await request(server())
      .get(`/api/v1/files/${pdfData.id}`)
      .set('X-Widget-Session', widgetToken2)
      .expect(404);

    // Too many files (> 5 attachments) rejected on contact message path with too_many_files
    await expect(
      messagesService.sendMessageAsContact({
        contactId: contact1Id,
        channelId,
        ticketId: ticket1Id,
        content: 'Six files!',
        attachmentIds: [
          '6571a1f2c3d4e5f607182901',
          '6571a1f2c3d4e5f607182902',
          '6571a1f2c3d4e5f607182903',
          '6571a1f2c3d4e5f607182904',
          '6571a1f2c3d4e5f607182905',
          '6571a1f2c3d4e5f607182906',
        ],
      }),
    ).rejects.toMatchObject({ code: 'too_many_files' });

    // Agent A cannot delete an already-attached file (403); Manager CAN delete it (200)
    await request(server())
      .delete(`/api/v1/files/${pdfData.id}`)
      .set('Authorization', `Bearer ${agentAToken}`)
      .expect(403);

    await request(server())
      .delete(`/api/v1/files/${pdfData.id}`)
      .set('Authorization', `Bearer ${managerToken}`)
      .expect(200);

    await request(server())
      .get(`/api/v1/files/${pdfData.id}`)
      .set('Authorization', `Bearer ${agentAToken}`)
      .expect(404);
  });

  it('isolates user and widget attachments across two memberships and measures actual stored bytes', async () => {
    const users = app.get<UserRepository>(USER_REPOSITORY);
    const owner = await users.findByEmail('admin@files.test');
    if (!owner) throw new Error('Missing owner fixture');
    const session = async (slug: string) => {
      const { workspace } = await app
        .get(WorkspacesService)
        .createWorkspaceWithOwner({ name: slug, slug, ownerUserId: owner.id });
      await app.get(EntitlementService).ensureFreeSubscriptionForWorkspace(workspace.id);
      const issued = await app.get(AuthService).issueSessionForUser(owner, {}, workspace.id);
      return { id: workspace.id, header: 'Bearer ' + issued.accessToken };
    };
    const a = await session('attachment-alpha');
    const b = await session('attachment-beta');
    const route = '/api/v1/files';
    const bytes = Buffer.concat([PDF_BYTES, Buffer.alloc(24000)]);
    const upload = await request(server())
      .post(route)
      .set('Authorization', a.header)
      .attach('file', bytes, 'alpha.pdf')
      .expect(201);
    const attachment = (upload.body as ApiSuccess<AttachmentResponse>).data;
    const row = await mongoCtx.connection
      .collection('attachments')
      .findOne({ _id: new Types.ObjectId(attachment.id) });
    expect(row?.workspace_id).toEqual(new Types.ObjectId(a.id));
    expect(row?.storage_path).toMatch(new RegExp('^' + a.id + '/[0-9]{4}/[0-9]{2}/'));
    const path = route + '/' + attachment.id;
    await request(server()).get(path).set('Authorization', b.header).expect(404);
    await request(server()).delete(path).set('Authorization', b.header).expect(404);
    await request(server()).get(path).set('Authorization', a.header).expect(200);
    const usage = async (id: string) =>
      (await app.get(EntitlementService).usage(id)).gauges.find((g) => g.feature === 'storage_mb')
        ?.current;
    expect(await usage(a.id)).toBeCloseTo(bytes.length / 1048576, 7);
    expect(await usage(b.id)).toBe(0);
    const channel = await mongoCtx.connection
      .collection('channels')
      .findOne({ _id: new Types.ObjectId(channelId) });
    const widgetChannel = new Types.ObjectId();
    await mongoCtx.connection.collection('channels').insertOne({
      ...channel,
      _id: widgetChannel,
      workspace_id: new Types.ObjectId(b.id),
      public_token: 'file_beta_public',
    });
    const widget = signWidgetSessionToken(
      { contactId: contact1Id, channelId: widgetChannel.toString(), visitorId: 'beta-files' },
      jwtSecret,
    );
    const widgetResult = await request(server())
      .post(route)
      .set('x-widget-session', widget)
      .attach('file', bytes, 'widget.pdf')
      .expect(201);
    const widgetPath = route + '/' + (widgetResult.body as ApiSuccess<AttachmentResponse>).data.id;
    await request(server()).get(widgetPath).set('x-widget-session', widget).expect(200);
    await request(server()).get(widgetPath).set('Authorization', a.header).expect(404);
    await request(server()).get(widgetPath).set('Authorization', b.header).expect(200);
    await request(server()).delete(path).set('Authorization', a.header).expect(200);
    expect(await usage(a.id)).toBe(0);
    await request(server()).delete(widgetPath).set('Authorization', b.header).expect(200);
    expect(await usage(b.id)).toBe(0);
    await mongoCtx.connection
      .collection('subscriptions')
      .updateOne(
        { workspace_id: new Types.ObjectId(a.id) },
        { $set: { entitlement_overrides: { storage_mb: 1 } } },
      );
    app.get(EntitlementService).invalidateCache(a.id);
    const largePdf = Buffer.concat([PDF_BYTES, Buffer.alloc(600 * 1024)]);
    const attach = () =>
      request(server())
        .post(route)
        .set('Authorization', a.header)
        .attach('file', largePdf, 'quota.pdf');
    const results = await Promise.all([attach(), attach()]);
    expect(results.map((result) => result.status).sort()).toEqual([201, 402]);
    expect(await usage(a.id)).toBeCloseTo(largePdf.length / 1048576, 7);
    const saved = await mongoCtx.connection
      .collection('workspaces')
      .findOne({ slug: 'attachment-alpha' });
    expect(saved?.storage_bytes).toBe(largePdf.length);
  });

  it('cleans up stale unattached uploads via AttachmentHousekeepingJob with Mongo lock', async () => {
    const tempUpload = await request(server())
      .post('/api/v1/files')
      .set('Authorization', `Bearer ${agentAToken}`)
      .attach('file', Buffer.from('temporary note text'), 'temp.txt')
      .expect(201);
    const tempId = (tempUpload.body as ApiSuccess<AttachmentResponse>).data.id;

    // Run housekeeping with simulated future date (+25h)
    const futureNow = new Date(Date.now() + 25 * 60 * 60 * 1000);
    const report = await housekeepingJob.runOnce(futureNow);
    expect(report.skippedDueToLock).toBe(false);
    expect(report.deletedUnattachedCount).toBeGreaterThanOrEqual(1);

    await request(server())
      .get(`/api/v1/files/${tempId}`)
      .set('Authorization', `Bearer ${agentAToken}`)
      .expect(404);
  });
});
