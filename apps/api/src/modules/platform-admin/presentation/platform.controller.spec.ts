import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { STORAGE_PORT, type StoragePort } from '../../../common/storage/storage.port';
import { runInWorkspaceJob } from '../../../common/tenancy/tenant-context.util';
import { TENANT_OWNED_COLLECTIONS } from '../../../infrastructure/database/tenant-migration.util';
import { EntitlementService } from '../../billing';
import { WorkspaceLifecycleService } from '../application/workspace-lifecycle.service';
import { unzipSync, strFromU8 } from 'fflate';
import { Types } from 'mongoose';
import { randomBytes, randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import {
  platformLocationsSchema,
  platformSummarySchema,
  type PlatformRole,
} from '@kconnect/shared';
import request from 'supertest';
import {
  startTestMongoReplSet,
  type TestMongoContext,
} from '../../../../test/helpers/mongo-replset.util';
import { AppModule } from '../../../app.module';
import { configureApplication } from '../../../bootstrap.util';
import { verifyAccessToken } from '../../../common/auth/jwt-token.util';
import { encryptSecret } from '../../../common/security/encryption.util';
import { MetricsService } from '../../../common/observability/metrics.service';
import { MAIL_PORT } from '../../../common/mail/mail.port';
import {
  AuthService,
  PasswordHasherService,
  generateTotpCode,
  generateTotpSecret,
} from '../../auth';
import {
  INVOICING_REPOSITORY,
  SepayPaymentService,
  SubscriptionBillingService,
  type InvoicingRepository,
} from '../../billing';
import { USER_REPOSITORY, type UserRepository } from '../../users';
import { EmailChannelAdapter } from '../../email-channel';
import { WorkspacesService } from '../../workspaces';

describe('Platform roles, audited SePay queue and step-up', () => {
  jest.setTimeout(60_000);
  const encryptionKey = randomBytes(32).toString('base64');
  const jwt = randomBytes(32).toString('hex');
  const password = randomBytes(16).toString('hex') + 'pA!3';
  const reason = 'Confirmed against bank statement';
  const accountNumber = '0123499999';
  let db: TestMongoContext;
  let app: INestApplication;
  let users: UserRepository;
  let auth: AuthService;
  let billing: SubscriptionBillingService;
  let sepay: SepayPaymentService;
  let invoices: InvoicingRepository;
  let passwordHash: string;
  const mail = { send: jest.fn().mockResolvedValue(undefined) };
  let uploadDir: string;
  const server = () => app.getHttpServer() as Parameters<typeof request>[0];

  async function staff(platformRole: PlatformRole | null, mfa = true) {
    const user = await users.create({
      fullName: 'Test Staff',
      email: randomUUID() + '@local.test',
      passwordHash,
      platformRole,
      status: 'active',
      role: 'agent',
    });
    const secret = generateTotpSecret();
    if (mfa) {
      await users.updateTwoFactor(user.id, {
        isEnabled: true,
        secretEncrypted: encryptSecret(secret, encryptionKey),
      });
    }
    const login = await auth.login({ email: user.email, password });
    const issued =
      'challengeToken' in login
        ? await auth.verifyMfaChallenge({
            challenge_token: login.challengeToken,
            code: generateTotpCode(secret),
          })
        : login;
    return { user, secret, issued, header: 'Bearer ' + issued.accessToken };
  }

  beforeAll(async () => {
    db = await startTestMongoReplSet();
    uploadDir = await mkdtemp(join(tmpdir(), 'kc-platform-'));
    Object.assign(process.env, {
      NODE_ENV: 'test',
      UPLOAD_DIR: uploadDir,
      MONGODB_URI: db.uri,
      MONGODB_DB_NAME: db.dbName,
      JWT_ACCESS_SECRET: jwt,
      APP_ENCRYPTION_KEY: encryptionKey,
      ENABLE_SCHEDULED_JOBS: 'false',
      // The role matrix and independent step-up scenarios share one loopback address.
      RATE_LIMIT_LOGIN_PER_MIN: '50',
      FEATURE_MULTI_TENANT: 'true',
      SEPAY_ACCOUNT_NUMBER: accountNumber,
      SEPAY_ENABLED: 'true',
      PLATFORM_ADMIN_IP_ALLOWLIST: '127.0.0.1,::1',
    });
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(MAIL_PORT)
      .useValue(mail)
      .compile();
    app = module.createNestApplication();
    configureApplication(app);
    await app.init();
    users = app.get(USER_REPOSITORY);
    auth = app.get(AuthService);
    billing = app.get(SubscriptionBillingService);
    sepay = app.get(SepayPaymentService);
    invoices = app.get(INVOICING_REPOSITORY);
    passwordHash = await app.get(PasswordHasherService).hash(password);
  });

  afterAll(async () => {
    await app?.close();
    await db?.cleanup();
    if (uploadDir) await rm(uploadDir, { recursive: true, force: true });
    delete process.env.PLATFORM_ADMIN_IP_ALLOWLIST;
  });

  it('requires a live MFA session, caps rotation and rejects stale role claims', async () => {
    const path = '/api/v1/admin/payment-transactions';
    await request(server())
      .get(path)
      .set('Authorization', (await staff(null)).header)
      .expect(404);
    for (const denied of [await staff('support'), await staff('finance', false)]) {
      await request(server()).get(path).set('Authorization', denied.header).expect(403);
    }
    const actor = await staff('finance');
    expect(actor.issued.expiresIn).toBeLessThanOrEqual(600);
    const claims = verifyAccessToken(actor.issued.accessToken, jwt);
    const collection = db.connection.collection('refresh_tokens');
    const token = await collection.findOne({ family_id: claims.sid });
    expect(new Date(String(token?.expires_at)).getTime() - Date.now()).toBeLessThanOrEqual(
      8 * 3600_000,
    );
    await request(server()).get(path).set('Authorization', actor.header).expect(200);
    const rotated = await auth.refresh({ refresh_token: actor.issued.refreshToken });
    const current = await collection.findOne({ family_id: claims.sid, used_at: null });
    expect(current?.expires_at).toEqual(token?.expires_at);
    await users.update(actor.user.id, { platformRole: 'support' });
    await request(server())
      .get(path)
      .set('Authorization', 'Bearer ' + rotated.accessToken)
      .expect(403);
  });

  it('requires password and TOTP for privileged role changes and audits only safe fields', async () => {
    const actor = await staff('super_admin');
    const target = await staff(null);
    const path = '/api/v1/admin/users/' + target.user.id + '/platform-role';
    const grant = () =>
      request(server())
        .post(path)
        .set('Authorization', actor.header)
        .set('Idempotency-Key', 'test-privileged-grant')
        .send({ platform_role: 'super_admin', reason });
    await grant().expect(403);
    const elevate = (input: string) =>
      request(server())
        .post('/api/v1/admin/step-up')
        .set('Authorization', actor.header)
        .send({ password: input, code: generateTotpCode(actor.secret) });
    await elevate(password + 'wrong').expect(401);
    await grant().expect(403);
    await elevate(password).expect(200);
    await grant().expect(200);
    await grant().expect(200);
    await db.connection
      .collection('platform_step_ups')
      .updateMany({}, { $set: { expires_at: new Date(0) } });
    await grant().expect(403);
    expect((await users.findById(target.user.id))?.platformRole).toBe('super_admin');
    const logs = await db.connection
      .collection('platform_audit_logs')
      .find({ action: 'users.platform_role', target_id: target.user.id })
      .toArray();
    expect(logs).toHaveLength(1);
    expect(logs[0]).toMatchObject({
      reason,
      before: { platform_role: null },
      after: { platform_role: 'super_admin' },
    });
    for (const sensitive of [password, passwordHash, actor.secret, actor.issued.refreshToken]) {
      expect(JSON.stringify(logs)).not.toContain(sensitive);
    }
    await request(server())
      .get('/api/v1/admin/payment-transactions')
      .set('Authorization', target.header)
      .expect(403);
  });

  it('computes KPIs from historical prices, distinct conversions, active meters and outstanding balances', async () => {
    const admin = await staff('super_admin');
    const ids = Array.from({ length: 4 }, () => new Types.ObjectId());
    const plans = await db.connection.collection('plans').find().toArray();
    const paid = plans.find((plan) => plan.code === 'starter')?._id ?? new Types.ObjectId();
    const prices = [new Types.ObjectId(), new Types.ObjectId()];
    const now = new Date();
    const fixtures = [
      [
        'plan_prices',
        prices.map((_id, i) => ({
          _id,
          plan_id: paid,
          amount: i ? 2400000 : 299000,
          is_active: false,
          interval: i ? 'year' : 'month',
        })),
      ],
      [
        'workspaces',
        ids.map((_id, i) => ({
          _id,
          slug: 'seed-' + i,
          name: 'Seed ' + i,
          status: i === 3 ? 'suspended' : 'active',
          created_at: new Date(now.getTime() - i * 8 * 86400000),
        })),
      ],
      [
        'subscriptions',
        ids.map((workspace_id, i) => ({
          workspace_id,
          plan_id: i === 2 ? null : paid,
          status: 'active',
          interval: i === 1 ? 'year' : 'month',
          price_id: i === 2 ? null : prices[i % 2],
        })),
      ],
      [
        'subscription_events',
        [
          ...ids.map((workspace_id) => ({
            workspace_id,
            type: 'activated',
            metadata: { source: 'signup_free' },
          })),
          ...[0, 1, 1].map((i) => ({
            workspace_id: ids[i],
            type: 'upgraded',
            created_at: now,
            metadata: { invoice_id: 'inv' + i },
          })),
          { workspace_id: ids[2], type: 'cancelled', created_at: now },
        ],
      ],
      [
        'invoices',
        [
          {
            workspace_id: ids[0],
            number: 'SEED-001',
            payment_code: 'KCSEED123',
            status: 'open',
            due_at: new Date(0),
            total: 9000,
            amount_remaining: 3456,
          },
        ],
      ],
      ['payment_transactions', [{ sepay_id: 45678, status: 'unmatched', transfer_amount: 4000 }]],
      [
        'usage_buckets',
        [
          {
            workspace_id: ids[0],
            bucket_key: 'tickets',
            source: 'plan',
            granted: 10,
            used: 8,
            period_start: new Date(0),
          },
          {
            workspace_id: ids[0],
            bucket_key: 'tickets',
            source: 'plan',
            granted: 100,
            used: 100,
            period_start: new Date(1000),
          },
          { workspace_id: ids[0], bucket_key: 'tickets', source: 'addon', granted: 30, used: 3 },
          { workspace_id: ids[1], bucket_key: 'tickets', source: 'plan', granted: 50, used: 50 },
          {
            workspace_id: ids[1],
            bucket_key: 'tickets',
            source: 'addon',
            granted: 1000,
            used: 1000,
            expires_at: new Date(0),
          },
        ],
      ],
    ] as const;
    const cleanups: Array<() => Promise<unknown>> = [];
    try {
      for (const [collection, docs] of fixtures) {
        const rows = docs.map((doc) => ({ _id: new Types.ObjectId(), ...doc }));
        await db.connection.collection(collection).insertMany(rows);
        cleanups.push(() =>
          db.connection
            .collection(collection)
            .deleteMany({ _id: { $in: rows.map((row) => row._id) } }),
        );
      }
      const path = '/api/v1/admin/dashboard/summary';
      const get = () => request(server()).get(path).set('Authorization', admin.header).expect(200);
      const response = await get();
      const data = platformSummarySchema.parse((response.body as { data: unknown }).data);
      expect(data).toMatchObject({
        environment: 'test',
        platform_role: 'super_admin',
        total_workspaces: 4,
        signups_7d: 1,
        signups_30d: 4,
        mrr: 499000,
        arr: 5988000,
        churn_month: 1,
        free_signups: 4,
        converted: 2,
        conversion_rate: 0.5,
        overdue: { count: 1, amount: 3456 },
        unmatched: { count: 1, amount: 4000 },
        quota_exhaustions: 1,
        top_usage: [
          { workspace_id: String(ids[0]), used: 103, granted: 130 },
          { workspace_id: String(ids[1]), used: 50, granted: 50 },
        ],
      });
      const second = await get();
      expect((second.body as { data: unknown }).data).toEqual(data);
      const finance = await staff('finance');
      const csv = await request(server())
        .get(path + '/export')
        .set('Authorization', finance.header)
        .expect(200);
      expect(csv.headers['content-type']).toContain('text/csv');
      expect(csv.text).toContain('499000');
      expect(csv.text).toContain('5988000');
    } finally {
      for (const cleanup of cleanups) await cleanup();
    }
  });

  it('resolves exact tenant locations only, including duplicate contacts and masked billing lookups', async () => {
    const support = await staff('support');
    const finance = await staff('finance');
    const path = '/api/v1/admin/search';
    const lookup = (q: string, header = support.header) =>
      request(server()).get(path).query({ q }).set('Authorization', header);
    const locations = async (q: string, header = support.header) => {
      const result = await lookup(q, header).expect(200);
      return platformLocationsSchema.parse((result.body as { data: unknown }).data);
    };
    const workspace_id = new Types.ObjectId();
    const other = new Types.ObjectId();
    const fixtures = [
      [
        'tickets',
        'ticket',
        'kc-102345',
        {
          code: 'KC-102345',
          status: 'open',
          subject: 'secret subject',
          last_message_preview: 'secret message',
        },
      ],
      [
        'contacts',
        'contact',
        'Support@example.org',
        { email: 'support@example.org', notes: 'secret notes' },
      ],
      [
        'channels',
        'channel',
        'PublicTokenXYZ',
        {
          public_token: 'PublicTokenXYZ',
          identity_secret_encrypted: 'secret token',
          is_active: true,
        },
      ],
      [
        'invoices',
        'invoice',
        'kcxyz987',
        {
          number: 'INV-LOOKUP',
          payment_code: 'KCXYZ987',
          status: 'paid',
          billing_snapshot: { name: 'secret billing' },
        },
      ],
      [
        'payment_transactions',
        'payment',
        'ft90099',
        {
          sepay_id: 89009,
          reference_code: 'FT90099',
          status: 'matched',
          content: 'secret transfer',
        },
      ],
    ] as const;
    try {
      for (const [collection, resource, query, fields] of fixtures) {
        const _id = new Types.ObjectId();
        await db.connection.collection(collection).insertOne({ _id, workspace_id, ...fields });
        const result = await locations(query);
        expect(result).toEqual([
          {
            resource,
            resource_id: String(_id),
            workspace_id: String(workspace_id),
            status: 'status' in fields ? fields.status : 'active',
          },
        ]);
      }
      await db.connection.collection('contacts').insertMany([
        { workspace_id: other, email: 'support@example.org' },
        { workspace_id: other, email: 'support@example.org', deleted_at: new Date() },
      ]);
      expect(await locations('support@example.org')).toHaveLength(2);
      expect(await locations('INV-LOOKUP', finance.header)).toHaveLength(1);
      expect(await locations('KC-102345', finance.header)).toEqual([]);
      expect(await locations('.*@example.org')).toEqual([]);
      await lookup(' ').expect(400);
    } finally {
      for (const [collection] of fixtures)
        await db.connection
          .collection(collection)
          .deleteMany({ workspace_id: { $in: [workspace_id, other] } });
    }
  });

  it('binds support access to its live staff family, workspace, version and expiry', async () => {
    const actor = await staff('support');
    const other = await staff('super_admin');
    const customer = await staff(null);
    const { workspace } = await app.get(WorkspacesService).createWorkspaceWithOwner({
      name: 'Support target',
      slug: 'support-target',
      ownerUserId: customer.user.id,
    });
    const base = '/api/v1/admin/workspaces/' + workspace.id + '/support-sessions';
    const start = (body: Record<string, unknown>, key = randomUUID(), header = actor.header) =>
      request(server())
        .post(base)
        .set('Authorization', header)
        .set('Idempotency-Key', key)
        .send(body);
    const key = randomUUID();
    const input = { reason, ticket_ref: 'KC-000021' };
    await start({ reason: 'short' }).expect(400);
    await start({ ...input, mode: 'elevated' }).expect(403);
    const first = await start(input, key).expect(200);
    const read = (res: request.Response) =>
      (res.body as { data: { id: string; access_token: string; expires_at: string; mode: string } })
        .data;
    const session = read(first);
    expect(first.headers['cache-control']).toContain('no-store');
    expect(first.text).not.toMatch(/refresh_token|session_hash/);
    const token = verifyAccessToken(session.access_token, jwt);
    expect(token).toMatchObject({
      sub: actor.user.id,
      impersonated_by: actor.user.id,
      sm: session.id,
      sm_mode: 'read_only',
      wid: workspace.id,
      wrole: 'viewer',
    });
    expect(token.pr).toBeUndefined();
    expect(token.exp - token.iat).toBeLessThanOrEqual(3600);
    expect(read(await start(input, key).expect(200)).id).toBe(session.id);
    await start({ ...input, reason: 'An unrelated incident' }, key).expect(409);
    const current = (access: string) =>
      request(server())
        .get('/api/v1/workspaces/current')
        .set('Authorization', 'Bearer ' + access);
    expect((await current(session.access_token).expect(200)).body).toMatchObject({
      data: { id: workspace.id },
    });
    const access = 'Bearer ' + session.access_token;
    await request(server())
      .patch('/api/v1/workspaces/current')
      .set('Authorization', access)
      .send({ name: 'Not permitted' })
      .expect(403);
    await request(server())
      .get('/api/v1/admin/dashboard/summary')
      .set('Authorization', access)
      .expect(403);
    await request(server())
      .post('/api/v1/auth/switch-workspace')
      .set('Authorization', access)
      .send({ workspace_id: workspace.id })
      .expect(403);
    await expect(auth.refresh({ refresh_token: session.access_token })).rejects.toThrow();
    const path = '/api/v1/admin/support-sessions/' + session.id;
    const extend = (header: string) =>
      request(server())
        .post(path + '/extend')
        .set('Authorization', header)
        .send({ reason });
    await extend(other.header).expect(403);
    const extended = read(await extend(actor.header).expect(200));
    expect(extended.access_token).not.toBe(session.access_token);
    await current(session.access_token).expect(401);
    await current(extended.access_token).expect(200);
    await request(server())
      .delete(path)
      .set('Authorization', other.header)
      .send({ reason })
      .expect(403);
    await request(server())
      .delete(path)
      .set('Authorization', actor.header)
      .send({ reason })
      .expect(200);
    await current(extended.access_token).expect(401);
    await extend(actor.header).expect(409);
    await start(input, key).expect(409);
    const elevated = read(
      await start({ ...input, mode: 'elevated', confirm_elevation: true }).expect(200),
    );
    const write = verifyAccessToken(elevated.access_token, jwt);
    expect(write).toMatchObject({ sm_mode: 'elevated', wrole: 'admin' });
    expect(write.exp - write.iat).toBeLessThanOrEqual(1800);
    await current(elevated.access_token).expect(200);
    await request(server())
      .post('/api/v1/admin/support-sessions/' + elevated.id + '/extend')
      .set('Authorization', actor.header)
      .send({ reason })
      .expect(403);
    await start(input, key).expect(409);
    await db.connection
      .collection<{ _id: string; expires_at: Date }>('support_sessions')
      .updateOne({ _id: elevated.id }, { $set: { expires_at: new Date(0) } });
    await current(elevated.access_token).expect(401);
    const last = read(
      await start({ ...input, mode: 'elevated' }, randomUUID(), other.header).expect(200),
    );
    await current(last.access_token).expect(200);
    await auth.revokePlatformSessions(other.user.id);
    await current(last.access_token).expect(401);
    const events = await db.connection
      .collection('platform_audit_logs')
      .find({ actor_user_id: actor.user.id, workspace_id: workspace.id })
      .toArray();
    expect(events.map((event) => String(event.action))).toEqual(
      expect.arrayContaining([
        'support_sessions.start',
        'support_sessions.extend',
        'support_sessions.end',
      ]),
    );
    expect(JSON.stringify(events)).not.toContain(session.access_token);
    expect(JSON.stringify(events)).not.toContain(token.sid);
  });

  it('isolates support reads and signed replies, including private notes and secret-bearing writes', async () => {
    const actor = await staff('super_admin');
    const customer = await staff(null);
    const { workspace } = await app.get(WorkspacesService).createWorkspaceWithOwner({
      name: 'Support privacy',
      slug: 'support-privacy',
      ownerUserId: customer.user.id,
    });
    const workspace_id = new Types.ObjectId(workspace.id);
    const foreignId = new Types.ObjectId();
    const channel_id = new Types.ObjectId();
    const ticket_id = new Types.ObjectId();
    const otherTicket = new Types.ObjectId();
    const now = new Date();
    const stamps = { created_at: now, updated_at: now, deleted_at: null };
    const ticket = {
      ...stamps,
      channel_id,
      channel_type: 'web_chat',
      contact_id: new Types.ObjectId(),
      subject: 'Scoped ticket',
      status: 'open',
      last_message_at: now,
    };
    await db.connection.collection('tickets').insertMany([
      { ...ticket, workspace_id, _id: ticket_id, code: 'KC-222101' },
      {
        ...ticket,
        workspace_id: foreignId,
        _id: otherTicket,
        code: 'KC-222102',
        subject: 'Sensitive foreign ticket',
      },
    ]);
    const note = {
      ...stamps,
      ticket_id,
      workspace_id,
      type: 'note',
      sender_type: 'agent',
      is_internal: true,
    };
    await db.connection.collection('ticket_messages').insertMany([
      { ...note, visibility: 'private', content: 'Sensitive private content' },
      { ...note, metadata: { visibility: 'private' }, content: 'Sensitive metadata' },
      { ...note, workspace_id: foreignId, content: 'Sensitive foreign note' },
      { ...note, content: 'Shared note' },
    ]);
    await db.connection.collection('channels').insertOne({
      ...stamps,
      workspace_id,
      _id: channel_id,
      type: 'web_chat',
      name: 'Support test',
      public_token: 'ch_' + randomUUID(),
      config: { smtp: { password: 'Sensitive password' } },
      identity_secret_encrypted: 'Sensitive secret',
    });
    const enter = async (mode: string) => {
      const res = await request(server())
        .post('/api/v1/admin/workspaces/' + workspace.id + '/support-sessions')
        .set('Authorization', actor.header)
        .send({ mode, reason })
        .expect(200);
      return 'Bearer ' + (res.body as { data: { access_token: string } }).data.access_token;
    };
    const readOnly = await enter('read_only');
    const elevated = await enter('elevated');
    const get = (path: string) =>
      request(server())
        .get('/api/v1/' + path)
        .set('Authorization', readOnly);
    const chan = 'channels/' + channel_id.toHexString();
    const inbox = '/api/v1/tickets/' + ticket_id.toHexString() + '/messages';
    const channel = await get(chan).expect(200);
    expect(channel.text).toContain('Support test');
    expect(channel.text).not.toContain('Sensitive');
    await get('tickets/' + otherTicket.toHexString()).expect(404);
    const history = await request(server())
      .get(inbox + '?include_internal=true')
      .set('Authorization', readOnly)
      .expect(200);
    expect(history.text).toContain('Shared note');
    expect(history.text).not.toContain('Sensitive');
    for (const path of ['integrations/api-tokens', 'integrations/webhooks'])
      await get(path).expect(403);
    for (const path of [
      chan + '/rotate-token',
      chan + '/rotate-identity-secret',
      'workspaces/current/transfer-ownership',
      'billing/checkout',
      'integrations/api-tokens',
      'tickets/' + ticket_id.toHexString() + '/claim',
    ]) {
      await request(server())
        .post('/api/v1/' + path)
        .set('Authorization', elevated)
        .send({})
        .expect(403);
    }
    const patch = (path: string, body: Record<string, unknown>) =>
      request(server())
        .patch('/api/v1/' + path)
        .set('Authorization', elevated)
        .send(body);
    await patch(chan, { config: { password: 'replace' } }).expect(403);
    await patch('billing/profile', {}).expect(403);
    await request(server())
      .post('/api/v1/tickets/' + otherTicket.toHexString() + '/messages')
      .set('Authorization', elevated)
      .send({ content: 'Blocked reply' })
      .expect(404);
    expect(
      await db.connection.collection('ticket_messages').countDocuments({ ticket_id: otherTicket }),
    ).toBe(0);
    await patch('workspaces/current', { billing_profile: { company_name: 'Attempt' } }).expect(403);
    await patch('workspaces/current', { name: 'New support name' }).expect(200);
    await request(server())
      .put('/api/v1/users/me/availability')
      .set('Authorization', elevated)
      .send({ availability: 'online' })
      .expect(403);
    await request(server())
      .post(inbox)
      .set('Authorization', readOnly)
      .send({ content: 'test' })
      .expect(403);
    const sent = await request(server())
      .post(inbox)
      .set('Authorization', elevated)
      .send({ content: 'Hello' })
      .expect(201);
    expect(sent.body).toMatchObject({
      data: { sender_id: null, content: 'Hello\n\n— KConnect Support' },
    });
    expect(
      await db.connection
        .collection('ticket_messages')
        .countDocuments({ workspace_id, ticket_id, content: /KConnect Support/ }),
    ).toBe(1);
    expect(
      await db.connection
        .collection('workspace_members')
        .countDocuments({ workspace_id, user_id: new Types.ObjectId(actor.user.id) }),
    ).toBe(0);
  });

  it('shows the owner each support request, masks payloads, and honors notification and approval policy', async () => {
    const staffer = await staff('support');
    const customer = await staff(null);
    const { workspace } = await app.get(WorkspacesService).createWorkspaceWithOwner({
      name: 'Owner visibility',
      slug: 'owner-visibility',
      ownerUserId: customer.user.id,
    });
    const switchWorkspace = await request(server())
      .post('/api/v1/auth/switch-workspace')
      .set('Authorization', customer.header)
      .send({ workspace_id: workspace.id })
      .expect(200);
    const owner =
      'Bearer ' + (switchWorkspace.body as { data: { access_token: string } }).data.access_token;
    const settings = '/api/v1/workspaces/current/support-policy';
    const policy = (body: Record<string, unknown>) =>
      request(server()).put(settings).set('Authorization', owner).send(body);
    const reason = 'Troubleshooting missing inbox messages';
    const start = (mode: string, key: string = randomUUID()) =>
      request(server())
        .post('/api/v1/admin/workspaces/' + workspace.id + '/support-sessions')
        .set('Authorization', staffer.header)
        .set('Idempotency-Key', key)
        .send({ mode, reason, confirm_elevation: true });
    const readHistory = () =>
      request(server())
        .get('/api/v1/audit-logs?entity_type=support_session')
        .set('Authorization', owner);
    const notifications = () =>
      (mail.send.mock.calls as unknown[][]).filter(
        (args: unknown[]) =>
          (args[0] as { to: string; subject: string }).to === customer.user.email &&
          (args[0] as { subject: string }).subject.includes('KConnect Support'),
      );
    const before = notifications().length;
    await start('read_only').expect(200);
    expect(notifications()).toHaveLength(before);
    const key = randomUUID();
    const res = await start('elevated', key).expect(200);
    const { id, access_token } = (res.body as { data: { id: string; access_token: string } }).data;
    await start('elevated', key).expect(200);
    expect(notifications()).toHaveLength(before + 1);
    const support = 'Bearer ' + access_token;
    await request(server())
      .get('/api/v1/workspaces/current/members?secret=never-log-this')
      .set('Authorization', support)
      .expect(200);
    await request(server())
      .patch('/api/v1/workspaces/current')
      .set('Authorization', support)
      .send({ name: 'Updated workspace' })
      .expect(200);
    await request(server())
      .put(settings)
      .set('Authorization', support)
      .send({ notify_owner_on_support_access: false })
      .expect(403);
    await request(server())
      .delete('/api/v1/admin/support-sessions/' + id)
      .set('Authorization', staffer.header)
      .send({ reason })
      .expect(200);
    const history = await readHistory().expect(200);
    const records = (
      history.body as {
        data: {
          entity_id: string;
          actor_type: string;
          actor_id: string;
          request_id: string;
          action: string;
          changes: { after: { reason: string; count?: number; outcome?: string } };
        }[];
      }
    ).data.filter((item) => item.entity_id === id);
    expect(records.map((row) => row.action).sort()).toEqual([
      'support_sessions.end',
      'support_sessions.read',
      'support_sessions.start',
      'support_sessions.write',
      'support_sessions.write',
    ]);
    expect(records.some((row) => row.changes.after.outcome === 'denied')).toBe(true);
    expect(records.find((row) => row.action === 'support_sessions.read')?.changes.after.count).toBe(
      1,
    );
    expect(history.text).not.toContain('never-log-this');
    expect(history.text).not.toContain(access_token);
    for (const item of records) {
      expect(item).toMatchObject({
        actor_type: 'platform',
        actor_id: staffer.user.id,
        changes: { after: { reason } },
      });
      const matching = await db.connection.collection('platform_audit_logs').findOne({
        workspace_id: workspace.id,
        impersonation_session_id: id,
        request_id: item.request_id,
        action: item.action,
      });
      expect(matching).toMatchObject({ reason, actor_user_id: staffer.user.id });
    }
    await policy({
      support_access_requires_approval: true,
      notify_owner_on_support_access: false,
    }).expect(200);
    await start('elevated').expect(403);
    expect((await readHistory().expect(200)).text).toContain('support_sessions.approval_requested');
    await policy({ approve_actor_id: staffer.user.id }).expect(200);
    const granted = await start('elevated').expect(200);
    const bearer =
      'Bearer ' + (granted.body as { data: { access_token: string } }).data.access_token;
    await request(server())
      .get('/api/v1/workspaces/current')
      .set('Authorization', bearer)
      .expect(200);
    await policy({ approve_actor_id: null }).expect(200);
    await request(server())
      .get('/api/v1/workspaces/current')
      .set('Authorization', bearer)
      .expect(403);
  });

  it('checks platform roles across the documented routes and rejects missing permissions before parsing the body', async () => {
    const prefix = '/api/v1/admin/';
    const docs = await request(server()).get('/api/docs-json').expect(200);
    const routes = Object.entries(
      (docs.body as { paths: Record<string, Record<string, unknown>> }).paths,
    ).filter(([path]) => path.startsWith(prefix));
    const paths = routes.map(([path]) => path.slice(prefix.length));
    expect(paths).toEqual(
      expect.arrayContaining([
        'dashboard/summary',
        'dashboard/summary/export',
        'search',
        'users',
        ...[
          'disable',
          'enable',
          'force-logout',
          'reset-password',
          'reset-2fa',
          'platform-role',
        ].map((name) => 'users/{id}/' + name),
        'audit-logs',
        'audit-logs/export',
        'step-up',
        'announcements',
        'announcements/{id}',
        'platform-settings',
        'reconciliation/daily',
        'payment-transactions',
        ...['assign', 'ignore', 'credit'].map((name) => 'payment-transactions/{id}/' + name),
        'invoices/{id}/refund',
        'workspaces',
        'workspaces/{id}',
        'workspaces/{id}/support-sessions',
        'support-sessions/{id}/extend',
        'support-sessions/{id}',
        'workspaces/{id}/export',
        'workspaces/{id}/exports/{exportId}',
        'workspaces/{id}/exports/{exportId}/download',
        'workspaces/{id}/grants',
        'workspaces/{id}/overrides',
        'workspaces/{id}/change-plan',
        'workspaces/{id}/change-owner',
        'workspaces/{id}/schedule-deletion',
        'workspaces/{id}/cancel-deletion',
        'workspaces/{id}/suspend',
        'workspaces/{id}/unsuspend',
        'workspaces/{id}/extend-trial',
        'subscriptions',
        'subscriptions/{id}/dunning',
        'invoices',
        'invoices/{id}',
        'invoices/{id}/extend-expiry',
        'invoices/{id}/void',
        'invoices/{id}/mark-paid',
        'invoices/{id}/regenerate-code',
        'invoices/{id}/credit-note',
        'features',
        'plans',
        'plans/{id}',
        'plans/{id}/publish',
        'plans/{id}/archive',
        'plans/{id}/prices',
        'plans/{id}/migrate-subscribers',
        'add-on-packs',
        'add-on-packs/{id}',
      ]),
    );
    const ordinary = await staff(null);
    for (const [path, operations] of routes) {
      for (const method of ['get', 'post', 'put', 'patch', 'delete'] as const) {
        if (!(method in operations)) continue;
        await request(server())
          [method](path.replace('{id}', ordinary.user.id))
          .set('Authorization', ordinary.header)
          .expect(404);
      }
    }
    for (const role of ['super_admin', 'support', 'finance'] as const) {
      const actor = await staff(role);
      const { workspace } = await app.get(WorkspacesService).createWorkspaceWithOwner({
        name: 'Permissions',
        slug: 'access-' + role.replace('_', '-'),
        ownerUserId: actor.user.id,
      });
      for (const [path, operations] of routes) {
        const name = path.slice(prefix.length);
        const url = path
          .replace('{id}', name.startsWith('workspaces/') ? workspace.id : actor.user.id)
          .replace('{exportId}', actor.user.id);
        const permitted =
          role === 'super_admin' ||
          name.startsWith('dashboard/') ||
          name === 'search' ||
          name === 'audit-logs' ||
          name === 'workspaces' ||
          name === 'workspaces/{id}' ||
          (role === 'finance' &&
            /workspaces\/\{id\}\/(overrides|grants|change-plan)$/.test(name)) ||
          name === 'step-up' ||
          (role === 'support' && name.includes('support-sessions')) ||
          (role === 'support' &&
            (name === 'users' ||
              /^users\/\{id\}\/(disable|enable|reset-password|force-logout)$/.test(name))) ||
          (role === 'finance' &&
            /^(payment-transactions|reconciliation|subscriptions|invoices)/.test(name));
        if ('get' in operations) {
          await request(server())
            .get(url)
            .query(name === 'search' ? { q: 'KC-123456' } : {})
            .set('Authorization', actor.header)
            .expect(
              permitted && (name.includes('{exportId}') || name === 'invoices/{id}')
                ? 404
                : permitted || ['features', 'plans', 'add-on-packs'].includes(name)
                  ? 200
                  : 403,
            );
        }
        for (const method of ['post', 'put', 'patch', 'delete'] as const) {
          if (!(method in operations)) continue;
          const stepRequired =
            name.endsWith('/platform-role') ||
            /\/(change-owner|schedule-deletion)$/.test(name) ||
            name.endsWith('/reset-2fa') ||
            name.endsWith('/refund') ||
            name.startsWith('announcements') ||
            name === 'platform-settings';
          await request(server())
            [method](url)
            .set('Authorization', actor.header)
            .send({})
            .expect(permitted && !stepRequired ? 400 : 403);
        }
      }
    }
  });

  it('exports a redacted ZIP for one workspace, authorizes downloads and expires the archive', async () => {
    const actor = await staff('super_admin');
    const other = await staff('super_admin');
    const { workspace } = await app.get(WorkspacesService).createWorkspaceWithOwner({
      name: 'Archive Alpha',
      slug: 'archive-alpha',
      ownerUserId: actor.user.id,
    });
    const workspace_id = new Types.ObjectId(workspace.id);
    const tickets = db.connection.collection('tickets');
    await tickets.insertMany([
      { workspace_id, code: 'KC-842633', subject: 'Phiếu nội bộ' },
      { workspace_id: new Types.ObjectId(), code: 'KC-842634', subject: 'Other workspace content' },
    ]);
    await db.connection.collection('channels').insertOne({
      workspace_id,
      public_token: 'DO_NOT_EXPORT_ME',
      identity_secret_encrypted: 'PRIVATE_VALUE',
      config: { smtp_password: 'hidden_password' },
      name: 'Alpha Support',
    });
    const storage = app.get<StoragePort>(STORAGE_PORT);
    const upload = await runInWorkspaceJob(workspace.id, () =>
      storage.put({ extension: 'txt', data: Buffer.from('tenant file') }),
    );
    await db.connection
      .collection('attachments')
      .insertOne({ workspace_id, storage_path: upload.relativePath });
    await db.connection
      .collection('ticket_messages')
      .insertOne({ workspace_id, type: 'note', is_internal: true, body: 'secret personal note' });
    const root = '/api/v1/admin/workspaces/' + workspace.id;
    const enqueue = () =>
      request(server())
        .post(root + '/export')
        .set('Authorization', actor.header)
        .set('Idempotency-Key', 'archive-key')
        .send({ reason })
        .expect(200);
    const accepted = await enqueue();
    const job = (accepted.body as { data: { id: string; status: string } }).data;
    expect(job.status).toBe('queued');
    expect((await enqueue()).body).toMatchObject({ data: { id: job.id } });
    const status = root + '/exports/' + job.id;
    const download = (as = actor) =>
      request(server())
        .get(status + '/download')
        .set('Authorization', as.header);
    await download().expect(409);
    const worker = app.get(WorkspaceLifecycleService);
    await Promise.all([worker.runOnce(), worker.runOnce()]);
    expect(
      (await request(server()).get(status).set('Authorization', actor.header).expect(200)).body,
    ).toMatchObject({ data: { status: 'ready' } });
    await download(other).expect(404);
    const file = await download()
      .buffer(true)
      .parse((res, callback) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('end', () => callback(null, Buffer.concat(chunks)));
      })
      .expect(200);
    expect(file.headers['content-type']).toContain('application/zip');
    const archive = unzipSync(file.body as Buffer);
    expect(strFromU8(archive['tickets.jsonl']!)).toContain('Phiếu nội bộ');
    const all = Object.values(archive)
      .map((bytes) => strFromU8(bytes))
      .join('');
    expect(all).toContain('Alpha Support');
    expect(all).toContain('tenant file');
    expect(all).not.toContain('secret personal note');
    expect(all).not.toMatch(
      /PRIVATE_VALUE|hidden_password|DO_NOT_EXPORT_ME|Other workspace content/,
    );
    await worker.runOnce(new Date(Date.now() + 25 * 3600000));
    await download().expect(404);
    expect(await db.connection.collection('workspace_archives.chunks').countDocuments()).toBe(0);
  });

  it('purges only due workspaces in batches, retries storage failures and records one completion', async () => {
    const actor = await staff('super_admin');
    const service = app.get(WorkspacesService);
    const { workspace } = await service.createWorkspaceWithOwner({
      name: 'Purge',
      slug: 'purge-due',
      ownerUserId: actor.user.id,
    });
    const workspace_id = new Types.ObjectId(workspace.id);
    const unrelated = new Types.ObjectId();
    const storage = app.get<StoragePort>(STORAGE_PORT);
    const put = (id: string) =>
      runInWorkspaceJob(id, () => storage.put({ extension: 'txt', data: Buffer.from('asset') }));
    const file = await put(workspace.id);
    const orphan = await put(workspace.id);
    const legacy = await storage.put({ extension: 'txt', data: Buffer.from('old asset') });
    const keep = await put(unrelated.toHexString());
    const dbConn = db.connection;
    const attachments = dbConn.collection('attachments');
    await attachments.insertMany([
      { workspace_id, storage_path: file.relativePath },
      { workspace_id, storage_path: legacy.relativePath, deleted_at: new Date() },
      { workspace_id: unrelated, storage_path: keep.relativePath },
    ]);
    await dbConn
      .collection('tickets')
      .insertMany(
        Array.from({ length: 505 }, (_, index) => ({ workspace_id, code: 'D-' + index })),
      );
    await dbConn.collection('tickets').insertOne({ workspace_id: unrelated, code: 'unrelated' });
    const counters = dbConn.collection<{ _id: string; seq: number }>('counters');
    const key = 'ws:' + workspace.id + ':ticket_code';
    await counters.insertOne({ _id: key, seq: 505 });
    await dbConn.collection('refresh_tokens').insertOne({ workspace_id, token_hash: randomUUID() });
    const root = '/api/v1/admin/workspaces/' + workspace.id;
    const post = (path: string, body: Record<string, string>) =>
      request(server()).post(path).set('Authorization', actor.header).send(body).expect(200);
    await post(root + '/export', { reason });
    const worker = app.get(WorkspaceLifecycleService);
    await worker.runOnce();
    await post('/api/v1/admin/step-up', { password, code: generateTotpCode(actor.secret) });
    await post(root + '/schedule-deletion', { reason, confirm_slug: workspace.slug });
    const workspaces = dbConn.collection('workspaces');
    const scheduled = await workspaces.findOne({ _id: workspace_id });
    const due = scheduled!.purge_after as Date;
    expect(due.getTime() - (scheduled!.deleted_at as Date).getTime()).toBe(30 * 86400000);
    await worker.runOnce(new Date(due.getTime() - 1));
    expect(await dbConn.collection('tickets').countDocuments({ workspace_id })).toBe(505);
    const deletion = jest
      .spyOn(storage, 'delete')
      .mockRejectedValueOnce(new Error('temporary failure'));
    await worker.runOnce(due);
    expect(deletion).toHaveBeenCalled();
    expect(app.get(MetricsService).renderPrometheus(true)).toContain(
      'kconnect_billing_events_total{event="purge_failure"} 1',
    );
    deletion.mockRestore();
    expect(await workspaces.findOne({ _id: workspace_id })).toBeTruthy();
    await Promise.all([worker.runOnce(due), worker.runOnce(due)]);
    await worker.runOnce(due);
    expect(await workspaces.findOne({ _id: workspace_id })).toBeNull();
    for (const name of [
      ...TENANT_OWNED_COLLECTIONS,
      'refresh_tokens',
      'workspace_members',
      'workspace_exports',
      'subscriptions',
      'invoices',
      'usage_buckets',
    ]) {
      expect(await dbConn.collection(name).countDocuments({ workspace_id })).toBe(0);
    }
    expect(await counters.findOne({ _id: key })).toBeNull();
    expect(
      await dbConn
        .collection('workspace_archives.files')
        .countDocuments({ 'metadata.workspace_id': workspace_id }),
    ).toBe(0);
    expect(
      await dbConn
        .collection('platform_audit_logs')
        .countDocuments({ workspace_id: workspace.id, action: 'workspaces.purge' }),
    ).toBe(1);
    expect(await users.findById(actor.user.id)).toMatchObject({ defaultWorkspaceId: null });
    for (const item of [file, legacy, orphan])
      await expect(storage.get(item.relativePath)).rejects.toThrow(/not found/i);
    const remaining = await storage.get(keep.relativePath);
    remaining.destroy();
    expect(await dbConn.collection('tickets').countDocuments({ workspace_id: unrelated })).toBe(1);
  });

  it('warns inactive Free owners twice, skips active and paid customers and archives reversibly', async () => {
    const actor = await staff('super_admin');
    const day = 86400000;
    const now = new Date();
    const stale = new Date(now.getTime() - 380 * day);
    const collection = db.connection.collection('workspaces');
    const make = async (slug: string) => {
      const customer = await staff(null, false);
      const { workspace } = await app
        .get(WorkspacesService)
        .createWorkspaceWithOwner({ name: slug, slug, ownerUserId: customer.user.id });
      await app.get(EntitlementService).ensureFreeSubscriptionForWorkspace(workspace.id);
      const _id = new Types.ObjectId(workspace.id);
      await collection.updateOne({ _id }, { $set: { created_at: stale, last_login_at: stale } });
      return { customer, workspace, _id };
    };
    const idle = await make('inactive-free');
    const active = await make('active-free');
    const paid = await make('paid-active');
    const root = '/api/v1/admin/workspaces/';
    await request(server())
      .post(root + paid.workspace.id + '/change-plan')
      .set('Authorization', actor.header)
      .send({ reason, plan_code: 'starter', interval: 'month', invoice: false })
      .expect(200);
    const worker = app.get(WorkspaceLifecycleService);
    mail.send.mockClear();
    await worker.runOnce(now);
    await worker.runOnce(now);
    expect(mail.send).toHaveBeenCalledTimes(2);
    expect(mail.send).toHaveBeenCalledWith(
      expect.objectContaining({ to: idle.customer.user.email }),
    );
    await auth.login({ email: active.customer.user.email, password });
    await worker.runOnce(new Date(now.getTime() + 7 * day));
    expect(mail.send).toHaveBeenCalledTimes(3);
    const read = (id: Types.ObjectId) => collection.findOne({ _id: id });
    expect(await read(idle._id)).toMatchObject({ status: 'active' });
    await worker.runOnce(new Date(now.getTime() + 14 * day));
    expect(await read(idle._id)).toMatchObject({
      status: 'suspended',
      archived_at: expect.any(Date) as Date,
      purge_after: null,
    });
    expect(await read(active._id)).toMatchObject({
      status: 'active',
      last_login_at: expect.any(Date) as Date,
    });
    expect(await read(paid._id)).toMatchObject({ status: 'active' });
    await request(server())
      .post(root + idle.workspace.id + '/unsuspend')
      .set('Authorization', actor.header)
      .send({ reason })
      .expect(200);
    await worker.runOnce(new Date(now.getTime() + 15 * day));
    expect(await read(idle._id)).toMatchObject({ status: 'active', archived_at: null });
  });

  it('applies workspace grants and overrides immediately, and preserves suspension across a deletion cancellation', async () => {
    const actor = await staff('super_admin');
    const finance = await staff('finance');
    const { workspace } = await app.get(WorkspacesService).createWorkspaceWithOwner({
      name: 'Lotus Operations',
      slug: 'ops-lotus',
      ownerUserId: actor.user.id,
    });
    const base = '/api/v1/admin/workspaces';
    const url = base + '/' + workspace.id;
    const details = () => request(server()).get(url).set('Authorization', actor.header).expect(200);
    const change = (
      action: string,
      input: Record<string, unknown> = {},
      as = actor,
      key = randomUUID(),
    ) =>
      request(server())
        .post(url + '/' + action)
        .set('Authorization', as.header)
        .set('Idempotency-Key', key)
        .send({ reason, ...input });
    const list = await request(server())
      .get(base)
      .query({ q: 'ops-lotus' })
      .set('Authorization', actor.header)
      .expect(200);
    expect(list.body).toMatchObject({
      data: {
        total: 1,
        items: [{ id: workspace.id, usage_percent: 0, owner_email: actor.user.email }],
      },
    });
    const workspace_id = new Types.ObjectId(workspace.id);
    await db.connection.collection('channels').insertOne({
      workspace_id,
      type: 'web_chat',
      name: 'Operator chat',
      public_token: randomUUID(),
      is_active: true,
    });
    await db.connection.collection('teams').insertOne({
      workspace_id,
      name: 'Customer success',
      is_active: true,
      slug: 'customer-' + workspace.id,
    });
    const snapshot = await details();
    expect(snapshot.body).toMatchObject({
      data: {
        channels: [{ name: 'Operator chat' }],
        teams: [{ name: 'Customer success' }],
        members: [{ email: actor.user.email }],
      },
    });
    expect(snapshot.text).not.toContain('public_token');
    const restricted = await request(server())
      .get(url)
      .set('Authorization', finance.header)
      .expect(200);
    expect(restricted.text).not.toContain('Operator chat');
    expect(restricted.text).not.toContain('Customer success');
    await change(
      'change-plan',
      { plan_code: 'starter', interval: 'month', invoice: false },
      finance,
    ).expect(200);
    expect((await details()).body).toMatchObject({ data: { usage: { plan_code: 'starter' } } });
    const expires_at = new Date(Date.now() + 86400000).toISOString();
    const key = randomUUID();
    for (let i = 0; i < 2; i++)
      await change(
        'grants',
        { bucket_key: 'tickets', amount: 43, expires_at },
        finance,
        key,
      ).expect(200);
    const override = (values: Record<string, unknown>) =>
      request(server())
        .put(url + '/overrides')
        .set('Authorization', finance.header)
        .send({ reason, values, expires_at });
    await override({ seats: 'invalid' }).expect(400);
    await override({ seats: 42 }).expect(200);
    const {
      data: { usage },
    } = (await details()).body as {
      data: {
        usage: {
          gauges: { feature: string; limit: number }[];
          meters: { bucket_key: string; granted: number }[];
        };
      };
    };
    expect(usage.gauges.find((g) => g.feature === 'seats')?.limit).toBe(42);
    expect(usage.meters.find((g) => g.bucket_key === 'tickets')?.granted).toBe(543);
    await change('suspend').expect(400);
    await change('suspend', { confirm_slug: 'wrong-slug' }).expect(400);
    await change('suspend', { confirm_slug: workspace.slug }).expect(200);
    await change('schedule-deletion').expect(403);
    await request(server())
      .post('/api/v1/admin/step-up')
      .set('Authorization', actor.header)
      .send({ password, code: generateTotpCode(actor.secret) })
      .expect(200);
    await change('schedule-deletion', { confirm_slug: 'another-tenant' }).expect(400);
    await change('change-owner', {
      confirm_slug: 'another-tenant',
      target_user_id: finance.user.id,
    }).expect(400);
    await change('schedule-deletion', { confirm_slug: workspace.slug }).expect(200);
    await change('cancel-deletion').expect(200);
    expect((await details()).body).toMatchObject({
      data: { workspace: { status: 'suspended', purge_after: null } },
    });
    await change('unsuspend').expect(200);
    expect((await details()).body).toMatchObject({
      data: { workspace: { status: 'active' }, usage: { plan_code: 'starter' } },
    });
  });

  it('settles only the remaining balance once, preserves payment history and caps concurrent credit notes', async () => {
    const staffUser = await staff('finance');
    const { workspace } = await app.get(WorkspacesService).createWorkspaceWithOwner({
      name: 'Manual',
      slug: 'test-manual',
      ownerUserId: staffUser.user.id,
    });
    const create = async () =>
      (
        await billing.checkout(
          workspace.id,
          { plan_code: 'starter', interval: 'month' },
          staffUser.user.id,
        )
      ).invoice;
    const invoice = await create();
    const base = '/api/v1/admin/invoices/';
    const action = (
      id: string,
      op: string,
      params: Record<string, unknown> = {},
      key = randomUUID(),
    ) =>
      request(server())
        .post(base + id + '/' + op)
        .set('Authorization', staffUser.header)
        .set('Idempotency-Key', key)
        .send({ reason, ...params });
    const extended = await action(invoice.id, 'extend-expiry', { days: 3 }).expect(200);
    expect((await invoices.findInvoiceById(invoice.id))?.paymentCode).toBe(invoice.payment_code);
    expect(extended.body).toMatchObject({
      data: { expires_at: new Date(Date.parse(invoice.expires_at) + 3 * 86400000).toISOString() },
    });
    const regenerated = await action(invoice.id, 'regenerate-code').expect(200);
    expect(regenerated.text).not.toContain(invoice.payment_code);
    expect(await invoices.findInvoiceByPaymentCode(invoice.payment_code)).toBeNull();
    await action(invoice.id, 'void').expect(200);
    await action(invoice.id, 'mark-paid', { reference: 'cash-004' }).expect(409);
    const next = await create();
    await action(next.id, 'mark-paid').expect(400);
    const operator = await staff('super_admin');
    await request(server())
      .post('/api/v1/admin/workspaces/' + workspace.id + '/suspend')
      .set('Authorization', operator.header)
      .send({ reason, confirm_slug: workspace.slug })
      .expect(200);
    const key = randomUUID();
    await action(next.id, 'mark-paid', { reference: 'cash-005' }, key).expect(200);
    await action(next.id, 'mark-paid', { reference: 'cash-005' }, key).expect(200);
    expect(await invoices.listPaymentsByInvoice(next.id)).toHaveLength(1);
    expect(await invoices.findInvoiceById(next.id)).toMatchObject({
      status: 'paid',
      paymentMethod: 'manual',
      appliedToSubscriptionAt: expect.any(Date) as Date,
    });
    const dunning = (action: string) =>
      request(server())
        .post('/api/v1/admin/subscriptions/' + next.subscription_id + '/dunning')
        .set('Authorization', staffUser.header)
        .set('Idempotency-Key', randomUUID())
        .send({ workspace_id: workspace.id, action, reason });
    await dunning('pause').expect(200);
    const paused = await request(server())
      .get('/api/v1/admin/subscriptions')
      .query({ workspace_id: workspace.id })
      .set('Authorization', staffUser.header)
      .expect(200);
    expect(paused.body).toMatchObject({
      data: [{ id: next.subscription_id, dunning_paused: true }],
    });
    await dunning('resend').expect(409);
    await dunning('resume').expect(200);
    const note = () => action(next.id, 'credit-note', { amount: 200000 });
    const credits = await Promise.all([note(), note()]);
    expect(credits.map((x) => x.status).sort()).toEqual([200, 409]);
    expect(
      await db.connection.collection('workspaces').findOne({ slug: 'test-manual' }),
    ).toMatchObject({ credit_balance: 200000, status: 'suspended' });
    await action(next.id, 'refund', { amount: 99000, reference: 'refund-001' }).expect(403);
    await request(server())
      .post('/api/v1/admin/step-up')
      .set('Authorization', staffUser.header)
      .send({ password, code: generateTotpCode(staffUser.secret) })
      .expect(200);
    await action(next.id, 'refund', { amount: 99000, reference: 'refund-001' }).expect(200);
    expect(await invoices.findInvoiceById(next.id)).toMatchObject({ status: 'refunded' });
    expect(
      (await invoices.listPaymentsByInvoice(next.id)).filter((x) => x.direction === 'out'),
    ).toHaveLength(2);
  });

  it('limits account actions, revokes sessions immediately and exports safe audit fields', async () => {
    const support = await staff('support');
    const admin = await staff('super_admin');
    const customer = await staff(null);
    const base = '/api/v1/admin/users';
    const exportPath = '/api/v1/admin/audit-logs/export?action=users.force_logout';
    const { workspace } = await app.get(WorkspacesService).createWorkspaceWithOwner({
      name: 'Invite',
      slug: 'staff-invite-test',
      ownerUserId: admin.user.id,
    });
    await db.connection.collection('workspace_invitations').insertOne({
      workspace_id: new Types.ObjectId(workspace.id),
      role: 'agent',
      email: customer.user.email,
      invited_by: new Types.ObjectId(admin.user.id),
      token_hash: randomUUID(),
      expires_at: new Date(Date.now() + 86400000),
      accepted_at: null,
    });
    const action = (op: string, actor = support, key = randomUUID()) =>
      request(server())
        .post(base + '/' + customer.user.id + '/' + op)
        .set('Authorization', actor.header)
        .set('Idempotency-Key', key)
        .send({ reason });
    const find = await request(server())
      .get(base)
      .query({ q: customer.user.email })
      .set('Authorization', support.header)
      .expect(200);
    expect(find.text).toContain(customer.user.id);
    expect(find.body).toMatchObject({
      data: { items: [{ invitations: [{ workspace_id: workspace.id, role: 'agent' }] }] },
    });
    expect(find.text).not.toMatch(/password_hash|secret_encrypted|recovery_code|token_hash/);
    await action('reset-2fa').expect(403);
    await action('reset-2fa', admin).expect(403);
    const key = randomUUID();
    await action('force-logout', support, key).expect(200);
    await action('force-logout', support, key).expect(200);
    await request(server())
      .get('/api/v1/auth/me')
      .set('Authorization', customer.header)
      .expect(401);
    await expect(auth.refresh({ refresh_token: customer.issued.refreshToken })).rejects.toThrow();
    await action('disable').expect(200);
    expect((await users.findById(customer.user.id))?.status).toBe('disabled');
    await action('enable').expect(200);
    await action('reset-password').expect(200);
    await request(server())
      .post('/api/v1/admin/step-up')
      .set('Authorization', admin.header)
      .send({ password, code: generateTotpCode(admin.secret) })
      .expect(200);
    await action('reset-2fa', admin).expect(200);
    expect((await users.findById(customer.user.id))?.twoFactor).toMatchObject({
      isEnabled: false,
      secretEncrypted: null,
      recoveryCodeHashes: [],
    });
    const auditPage = async (cursor?: string) =>
      request(server())
        .get('/api/v1/admin/audit-logs')
        .query({ limit: 1, actor_user_id: support.user.id, cursor })
        .set('Authorization', admin.header)
        .expect(200);
    const pageOne = (await auditPage()).body as {
      data: Array<{ _id: string; created_at: string }>;
    };
    const latest = pageOne.data[0]!;
    const pageTwo = await auditPage(latest.created_at + '|' + latest._id);
    expect(pageTwo.text).not.toContain(latest._id);
    expect(pageTwo.body).toMatchObject({ data: [{ actor_user_id: support.user.id }] });
    await request(server()).get(exportPath).set('Authorization', support.header).expect(403);
    const csv = await request(server())
      .get(exportPath)
      .set('Authorization', admin.header)
      .expect(200);
    expect(csv.headers['content-type']).toContain('text/csv');
    expect(csv.text).toContain(customer.user.id);
    expect(csv.text.match(/users\.force_logout/g)).toHaveLength(1);
    expect(csv.text).not.toContain(passwordHash);
  });

  it('publishes a validated draft, retains price history and deduplicates catalog mutations', async () => {
    const actor = await staff('super_admin');
    const base = '/api/v1/admin/plans';
    const catalog = async () => {
      const response = await request(server())
        .get(base)
        .set('Authorization', actor.header)
        .expect(200);
      return (
        response.body as {
          data: Array<{
            id: string;
            code: string;
            entitlements: Record<string, unknown>;
            prices: { amount: number; is_active: boolean }[];
          }>;
        }
      ).data;
    };
    const starter = (await catalog()).find((plan) => plan.code === 'starter')!;
    const incomplete = await request(server())
      .post(base)
      .set('Authorization', actor.header)
      .send({ code: 'incomplete', name: 'Incomplete', description: 'Missing features', reason })
      .expect(200);
    const draftId = (incomplete.body as { data: { id: string } }).data.id;
    const invalid = await request(server())
      .post(base + '/' + draftId + '/publish')
      .set('Authorization', actor.header)
      .send({ reason });
    expect(invalid.body).toMatchObject({ error: { code: 'business_rule_violated' } });
    expect(invalid.text).toContain('entitlements.seats');
    const create = () =>
      request(server())
        .post(base)
        .set('Authorization', actor.header)
        .set('Idempotency-Key', 'admin-plan-create')
        .send({
          reason,
          code: 'growth',
          name: 'Growth',
          description: 'Growth plan',
          entitlements: starter.entitlements,
        });
    const draft = await create().expect(200);
    const { id } = (draft.body as { data: { id: string } }).data;
    expect((await create().expect(200)).body).toMatchObject({ data: { id, status: 'draft' } });
    const action = (name: string, body: Record<string, unknown> = {}) =>
      request(server())
        .post(base + '/' + id + '/' + name)
        .set('Authorization', actor.header)
        .send({ reason, ...body });
    await action('prices', { interval: 'month', amount: 100000 }).expect(200);
    await action('prices', { interval: 'month', amount: 120000 }).expect(200);
    expect((await catalog()).find((plan) => plan.id === id)?.prices).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ amount: 100000, is_active: false }),
        expect.objectContaining({ amount: 120000, is_active: true }),
      ]),
    );
    expect((await action('publish').expect(200)).body).toMatchObject({
      data: { status: 'active' },
    });
    await request(server())
      .put(base + '/' + id)
      .set('Authorization', actor.header)
      .send({ reason, entitlements: starter.entitlements, name: 'Growth Plus' })
      .expect(200);
    expect((await catalog()).find((plan) => plan.id === id)).toMatchObject({
      version_history: [{ version: 1 }, { version: 2 }],
    });
    await action('migrate-subscribers', { dry_run: false, preview_hash: 'a'.repeat(64) }).expect(
      409,
    );
    const preview = await action('migrate-subscribers', { dry_run: true }).expect(200);
    const { preview_hash } = (preview.body as { data: { preview_hash: string } }).data;
    expect(preview_hash).toHaveLength(64);
    await action('migrate-subscribers', { dry_run: false, preview_hash }).expect(200);
    expect(preview.body).toMatchObject({
      data: { dry_run: true, migrated_count: 0, target_version: 2 },
    });
    expect((await action('archive').expect(200)).body).toMatchObject({
      data: { status: 'archived' },
    });
    const free = (await catalog()).find((plan) => plan.code === 'free')!;
    const blocked = await request(server())
      .post(base + '/' + free.id + '/archive')
      .set('Authorization', actor.header)
      .send({ reason });
    expect(blocked.body).toMatchObject({ error: { code: 'business_rule_violated' } });
  });

  it('applies versioned settings, maintenance and targeted notices without restarting the API', async () => {
    const actor = await staff('super_admin');
    const customer = await staff(null, false);
    const { workspace } = await app.get(WorkspacesService).createWorkspaceWithOwner({
      name: 'Notices',
      slug: 'test-notices',
      ownerUserId: customer.user.id,
    });
    const session = await auth.issueSessionForUser(customer.user, {}, workspace.id);
    const member = 'Bearer ' + session.accessToken;
    const admin = '/api/v1/admin/';
    const settings = admin + 'platform-settings';
    const update = (version: number, changes: Record<string, unknown>) =>
      request(server())
        .put(settings)
        .set('Authorization', actor.header)
        .send({ version, changes, reason });
    await update(0, { maintenance_mode: true }).expect(403);
    await request(server())
      .post(admin + 'step-up')
      .set('Authorization', actor.header)
      .send({ password, code: generateTotpCode(actor.secret) })
      .expect(200);
    await update(0, { grace_days: -1 }).expect(400);
    await update(0, {
      signup_mode: 'closed',
      feature_sepay_checkout: false,
      maintenance_mode: true,
      maintenance_message: 'Testing updates',
      maintenance_read_only: true,
    }).expect(200);
    await update(0, { signup_mode: 'open' }).expect(409);
    await request(server())
      .patch('/api/v1/billing/profile')
      .set('Authorization', member)
      .send({ company_name: 'Test' })
      .expect(503);
    const announcements = admin + 'announcements';
    const add = (plan_codes: string[]) =>
      request(server())
        .post(announcements)
        .set('Authorization', actor.header)
        .send({
          message: 'News for ' + plan_codes.join(),
          plan_codes,
          statuses: ['active'],
          reason,
          starts_at: new Date(Date.now() - 60000).toISOString(),
          ends_at: new Date(Date.now() + 3600000).toISOString(),
        });
    await add(['starter']).expect(200);
    const notice = await add(['free']).expect(200);
    const notices = () =>
      request(server()).get('/api/v1/platform/notices').set('Authorization', member).expect(200);
    const visible = await notices();
    expect(visible.text).toContain('Testing updates');
    expect(visible.text).toContain('News for free');
    expect(visible.text).not.toContain('News for starter');
    const { id, version } = (notice.body as { data: { id: string; version: number } }).data;
    await request(server())
      .delete(announcements + '/' + id)
      .set('Authorization', actor.header)
      .send({ reason, version })
      .expect(200);
    expect((await notices()).text).not.toContain('News for free');
    await update(1, {
      maintenance_mode: false,
      feature_email_channel: false,
      reserved_slugs: ['acme-test'],
    }).expect(200);
    const reserved = await request(server())
      .get('/api/v1/workspaces/slug-available?slug=acme-test')
      .expect(200);
    expect(reserved.body).toMatchObject({ data: { available: false, reason: 'reserved' } });
    expect(await app.get(EmailChannelAdapter).testConnectivity(customer.user.id)).toMatchObject({
      details: { feature_enabled: false },
    });
    await request(server())
      .post('/api/v1/billing/add-ons/checkout')
      .set('Authorization', member)
      .send({ add_on_code: 'addon_tickets_1000', quantity: 1 })
      .expect(503);
    expect(await invoices.listInvoicesByWorkspace(workspace.id)).toHaveLength(0);
    await request(server())
      .post('/api/v1/billing/checkout')
      .set('Authorization', member)
      .send({ plan_code: 'starter', interval: 'month' })
      .expect(503);
    await request(server())
      .post('/api/v1/auth/signup')
      .send({
        email: 'closed@example.org',
        full_name: 'New Customer',
        password,
        workspace_name: 'Closed Test',
      })
      .expect(403);
    await update(2, {
      feature_sepay_checkout: true,
      signup_mode: 'open',
      vat_mode: 'exclusive',
      vat_rate: 10,
      receiving_account_name: 'KC Platform',
    }).expect(200);
    const checkout = await request(server())
      .post('/api/v1/billing/checkout')
      .set('Authorization', member)
      .send({ plan_code: 'starter', interval: 'month' })
      .expect(201);
    expect(checkout.body).toMatchObject({
      data: {
        invoice: { subtotal: 299000, tax_total: 29900, total: 328900 },
        bank_details: { account_name: 'KC Platform' },
      },
    });
    await update(3, { vat_mode: 'inclusive', vat_rate: 10 }).expect(200);
    const addon = await billing.checkoutAddOnPack(
      workspace.id,
      { add_on_code: 'addon_tickets_1000', quantity: 1 },
      customer.user.id,
    );
    expect(addon.invoice.tax_total).toBe(Math.round(addon.invoice.total / 11));
    expect(addon.invoice.subtotal + addon.invoice.tax_total).toBe(addon.invoice.total);
    await update(4, { vat_rate: 0, receiving_account_name: null }).expect(200);
    expect(
      await db.connection
        .collection('platform_audit_logs')
        .countDocuments({ action: 'platform_settings.update' }),
    ).toBe(5);
  });

  it('credits or ignores an unmatched transfer once and isolates the audit history by actor', async () => {
    const actor = await staff('finance');
    const { workspace } = await app.get(WorkspacesService).createWorkspaceWithOwner({
      name: 'Credit test',
      slug: 'platform-credit',
      ownerUserId: actor.user.id,
    });
    const base = '/api/v1/admin/payment-transactions/';
    for (const action of ['credit', 'ignore'] as const) {
      const tx = await sepay.processTransaction(
        {
          id: action === 'credit' ? 909102 : 909103,
          gateway: 'Vietcombank',
          accountNumber,
          transactionDate: '2026-12-17 07:30:00',
          content: 'UNKNOWN',
          transferType: 'in',
          transferAmount: 75_000,
        },
        'webhook',
        true,
      );
      const url = base + tx.transaction_id + '/' + action;
      const body = action === 'credit' ? { reason, workspace_id: workspace.id } : { reason };
      await request(server()).post(url).set('Authorization', actor.header).send(body).expect(200);
      await request(server()).post(url).set('Authorization', actor.header).send(body).expect(409);
    }
    expect(
      await db.connection.collection('workspaces').findOne({ slug: 'platform-credit' }),
    ).toMatchObject({ credit_balance: 75_000 });
    const report = await sepay.getDailyReconciliationReport(new Date('2026-12-17T00:00:00Z'));
    expect(report).toMatchObject({
      bank_inflow_total: 75_000,
      overpaid_credited_total: 75_000,
      discrepancy_vnd: 0,
    });
    const audit = '/api/v1/admin/audit-logs?action=payment_transactions.credit';
    const history = await request(server())
      .get(audit)
      .set('Authorization', actor.header)
      .expect(200);
    expect(history.text).toContain(workspace.id);
    const other = await staff('support');
    const limited = await request(server())
      .get(audit + '&actor_user_id=' + actor.user.id)
      .set('Authorization', other.header)
      .expect(200);
    expect(limited.text).not.toContain(workspace.id);
  });

  it('manually assigns an unmatched payment exactly once, requires reason and masks account numbers', async () => {
    const actor = await staff('finance');
    const { workspace } = await app.get(WorkspacesService).createWorkspaceWithOwner({
      name: 'Customer',
      slug: 'platform-customer',
      ownerUserId: actor.user.id,
    });
    const { invoice } = await billing.checkout(
      workspace.id,
      { plan_code: 'starter', interval: 'month' },
      actor.user.id,
    );
    const incoming = await sepay.processTransaction(
      {
        id: 909101,
        gateway: 'Vietcombank',
        accountNumber,
        transactionDate: '2026-12-16 00:35:00',
        content: 'PAY 019283746501',
        transferType: 'in',
        transferAmount: invoice.total,
      },
      'webhook',
      true,
    );
    const url = '/api/v1/admin/payment-transactions';
    const queue = await request(server())
      .get(url + '?status=unmatched')
      .set('Authorization', actor.header)
      .expect(200);
    expect(queue.text).toContain(incoming.transaction_id);
    expect(queue.text).not.toContain('019283746501');
    expect(queue.text).not.toContain('"raw"');
    const filtered = async (date: string, amount: number, page = 1) =>
      request(server())
        .get(url)
        .query({ date, amount, page, limit: 1 })
        .set('Authorization', actor.header)
        .expect(200);
    expect((await filtered('2026-12-16', invoice.total)).body).toMatchObject({
      data: [{ id: incoming.transaction_id }],
    });
    expect((await filtered('2026-12-15', invoice.total)).text).not.toContain(
      incoming.transaction_id,
    );
    expect((await filtered('2026-12-16', 1)).text).not.toContain(incoming.transaction_id);
    expect((await filtered('2026-12-16', invoice.total, 2)).text).not.toContain(
      incoming.transaction_id,
    );
    const assign = (key: string, note = reason) =>
      request(server())
        .post(url + '/' + incoming.transaction_id + '/assign')
        .set('Authorization', actor.header)
        .set('Idempotency-Key', key)
        .send({ invoice_id: invoice.id, reason: note });
    await assign('payment-01', 'tiny').expect(400);
    const results = await Promise.all([assign('payment-01'), assign('payment-02')]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
    const successfulKey = results[0]?.status === 200 ? 'payment-01' : 'payment-02';
    await assign(successfulKey).expect(200);
    await assign(successfulKey, 'Another bank statement').expect(409);
    expect((await invoices.findInvoiceById(invoice.id))?.appliedToSubscriptionAt).toBeTruthy();
    expect(await invoices.listPaymentsByInvoice(invoice.id)).toHaveLength(1);
    const details = await request(server())
      .get('/api/v1/admin/invoices/' + invoice.id)
      .set('Authorization', actor.header)
      .expect(200);
    expect(details.body).toMatchObject({
      data: {
        id: invoice.id,
        payments: [{ amount: invoice.total, transaction_id: incoming.transaction_id }],
        transactions: [{ sepay_id: 909101 }],
      },
    });
    expect(details.text).not.toContain('019283746501');
    expect(details.text).not.toContain('"raw"');
    const logs = await db.connection
      .collection('platform_audit_logs')
      .find({ target_id: incoming.transaction_id, action: 'payment_transactions.assign' })
      .toArray();
    expect(logs).toHaveLength(1);
    expect(logs[0]).toMatchObject({
      actor_user_id: actor.user.id,
      reason,
      request_id: expect.any(String) as string,
      before: { status: 'unmatched' },
      after: { status: 'matched' },
    });
    await request(server())
      .get('/api/v1/admin/reconciliation/daily?date=2026-12-16')
      .set('Authorization', actor.header)
      .expect(200);
  });
});
