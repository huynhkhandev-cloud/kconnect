import { randomBytes } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { getModelToken } from '@nestjs/mongoose';
import { Test } from '@nestjs/testing';
import type { AuthMeResponse } from '@kconnect/shared';
import type { Model } from 'mongoose';
import request from 'supertest';
import { AppModule } from '../../../app.module';
import { configureApplication } from '../../../bootstrap.util';
import { verifyAccessToken } from '../../../common/auth/jwt-token.util';
import { AppError } from '../../../common/errors/app-error.util';
import { MAIL_PORT } from '../../../common/mail/mail.port';
import {
  clearAllCollections,
  startTestMongoReplSet,
  type TestMongoContext,
} from '../../../../test/helpers/mongo-replset.util';
import { encryptSecret } from '../../../common/security/encryption.util';
import { generateTotpCode, generateTotpSecret, PasswordHasherService } from '../../auth';
import { USER_REPOSITORY, type UserRepository } from '../../users';
import { WorkspaceInvitationDocument } from '../infrastructure/schemas/workspace-invitation.schema';
import { WorkspacesService } from '../application/workspaces.service';
import {
  SEAT_LIMIT_CHECKER,
  WORKSPACE_REPOSITORY,
  type SeatLimitCheckerPort,
  type WorkspaceRepository,
} from '../domain/workspace.repository';

describe('S6.2 Workspace & Membership Model, Auth Switch, Invitations & Status Guards', () => {
  jest.setTimeout(60_000);

  let mongoCtx: TestMongoContext;
  let app: INestApplication;
  let userRepo: UserRepository;
  let workspaceRepo: WorkspaceRepository;
  let workspacesService: WorkspacesService;
  const hasher = new PasswordHasherService();
  const jwtSecret = randomBytes(32).toString('hex');
  const encryptionKey = randomBytes(32).toString('base64');
  let blockSeats = false;

  const seatCheckerMock: SeatLimitCheckerPort = {
    async assertSeatAvailable(workspaceId: string) {
      if (blockSeats) {
        throw new AppError('limit_reached', 'Seat limit reached for current plan', [
          { field: 'seats', issue: `workspace ${workspaceId} at seat capacity` },
        ]);
      }
      await Promise.resolve();
    },
  };

  beforeAll(async () => {
    mongoCtx = await startTestMongoReplSet();
    process.env.NODE_ENV = 'test';
    process.env.MONGODB_URI = mongoCtx.uri;
    process.env.MONGODB_DB_NAME = mongoCtx.dbName;
    process.env.JWT_ACCESS_SECRET = jwtSecret;
    process.env.APP_ENCRYPTION_KEY = encryptionKey;
    process.env.ENABLE_SCHEDULED_JOBS = 'false';

    const mod = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(MAIL_PORT)
      .useValue({ send: jest.fn().mockResolvedValue({ messageId: 'mock-id' }) })
      .overrideProvider(SEAT_LIMIT_CHECKER)
      .useValue(seatCheckerMock)
      .compile();

    // Also attach seatLimitChecker via service prototype override if optional token wasn't registered
    app = mod.createNestApplication();
    configureApplication(app);
    await app.init();
    await mod
      .get<Model<WorkspaceInvitationDocument>>(getModelToken(WorkspaceInvitationDocument.name))
      .init();

    userRepo = app.get<UserRepository>(USER_REPOSITORY);
    workspaceRepo = app.get<WorkspaceRepository>(WORKSPACE_REPOSITORY);
    workspacesService = app.get(WorkspacesService);
    // Inject test seat limit checker directly into WorkspacesService for T6.2.4 seat-limit test
    Object.defineProperty(workspacesService, 'seatLimitChecker', {
      value: seatCheckerMock,
      writable: true,
    });
  });

  afterAll(async () => {
    if (app) await app.close();
    if (mongoCtx) await mongoCtx.cleanup();
  });

  beforeEach(async () => {
    blockSeats = false;
    await clearAllCollections(mongoCtx.connection);
  });

  it('supports multi-workspace login, GET /me/workspaces, POST /auth/switch-workspace, and refresh keeping wid', async () => {
    const httpServer = app.getHttpServer() as Parameters<typeof request>[0];
    const password = 'StrongWorkspacePass#2026';
    const passwordHash = await hasher.hash(password);

    const owner = await userRepo.create({
      email: 'founder@saas.test',
      fullName: 'Founder User',
      role: 'agent',
      status: 'active',
      passwordHash,
      platformRole: 'super_admin',
    });

    const { workspace: wsA } = await workspacesService.createWorkspaceWithOwner({
      name: 'Alpha Corp',
      slug: 'alpha-corp',
      ownerUserId: owner.id,
    });
    const { workspace: wsB } = await workspacesService.createWorkspaceWithOwner({
      name: 'Beta Studio',
      slug: 'beta-studio',
      ownerUserId: owner.id,
    });
    // Set default back to wsA
    await userRepo.update(owner.id, { defaultWorkspaceId: wsA.id });

    const secret = generateTotpSecret();
    await userRepo.updateTwoFactor(owner.id, {
      isEnabled: true,
      secretEncrypted: encryptSecret(secret, encryptionKey),
    });
    // Login -> JWT carries wid=wsA, wrole=owner, pr=super_admin
    const loginRes = await request(httpServer)
      .post('/api/v1/auth/login')
      .send({ email: 'founder@saas.test', password, totp_code: generateTotpCode(secret) })
      .expect(200);

    const loginData = (loginRes.body as { data: { access_token: string; refresh_token: string } })
      .data;
    const claimsA = verifyAccessToken(loginData.access_token, jwtSecret);
    expect(claimsA.wid).toBe(wsA.id);
    expect(claimsA.wrole).toBe('owner');
    expect(claimsA.pr).toBe('super_admin');

    // GET /me/workspaces returns both workspaces
    const wsListRes = await request(httpServer)
      .get('/api/v1/me/workspaces')
      .set('Authorization', `Bearer ${loginData.access_token}`)
      .expect(200);
    const listData = (wsListRes.body as { data: Array<{ workspace_slug: string }> }).data;
    expect(listData.map((w) => w.workspace_slug)).toEqual(['alpha-corp', 'beta-studio']);

    // GET /workspaces/current returns wsA
    const curA = await request(httpServer)
      .get('/api/v1/workspaces/current')
      .set('Authorization', `Bearer ${loginData.access_token}`)
      .expect(200);
    expect((curA.body as { data: { slug: string } }).data.slug).toBe('alpha-corp');

    // Switch to wsB -> new token bound to wsB
    const switchRes = await request(httpServer)
      .post('/api/v1/auth/switch-workspace')
      .set('Authorization', `Bearer ${loginData.access_token}`)
      .send({ workspace_id: wsB.id })
      .expect(200);
    const switchData = (switchRes.body as { data: { access_token: string; refresh_token: string } })
      .data;
    const claimsB = verifyAccessToken(switchData.access_token, jwtSecret);
    expect(claimsB.wid).toBe(wsB.id);
    expect(claimsB.wrole).toBe('owner');

    const curB = await request(httpServer)
      .get('/api/v1/workspaces/current')
      .set('Authorization', `Bearer ${switchData.access_token}`)
      .expect(200);
    expect((curB.body as { data: { slug: string } }).data.slug).toBe('beta-studio');

    // Workspace privileges override the user's legacy role in the shell.
    const me = await request(httpServer)
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${switchData.access_token}`)
      .expect(200);
    const session = (me.body as { data: AuthMeResponse }).data;
    expect(session.user).toMatchObject({
      role: 'admin',
      active_workspace_id: wsB.id,
      workspace_role: 'owner',
    });
    expect(session.permissions).toContain('settings:write');

    // Refresh keeps workspace B
    const refreshRes = await request(httpServer)
      .post('/api/v1/auth/refresh')
      .send({ refresh_token: switchData.refresh_token })
      .expect(200);
    const refreshedToken = (refreshRes.body as { data: { access_token: string } }).data
      .access_token;
    expect(verifyAccessToken(refreshedToken, jwtSecret).wid).toBe(wsB.id);
  });

  it('enforces invitation lifecycle with seat check hook, single-owner transfer, and TenantGuard/WorkspaceStatusGuard matrix', async () => {
    const httpServer = app.getHttpServer() as Parameters<typeof request>[0];
    const password = 'StrongWorkspacePass#2026';
    const passwordHash = await hasher.hash(password);

    const owner = await userRepo.create({
      email: 'owner@acme.test',
      fullName: 'Owner One',
      role: 'admin',
      status: 'active',
      passwordHash,
      emailVerifiedAt: new Date(),
    });

    const { workspace: ws, ownerMember } = await workspacesService.createWorkspaceWithOwner({
      name: 'Acme Support',
      slug: 'acme-support',
      ownerUserId: owner.id,
    });

    const loginRes = await request(httpServer)
      .post('/api/v1/auth/login')
      .send({ email: 'owner@acme.test', password })
      .expect(200);
    const ownerToken = (loginRes.body as { data: { access_token: string } }).data.access_token;

    // Seat exhaustion blocks inviting new member with 402 limit_reached
    blockSeats = true;
    await request(httpServer)
      .post('/api/v1/workspaces/current/invitations')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ email: 'teammate@acme.test', role: 'admin' })
      .expect(402);

    // Seat available -> invitation succeeds
    blockSeats = false;
    const inviteRes = await request(httpServer)
      .post('/api/v1/workspaces/current/invitations')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ email: 'teammate@acme.test', role: 'admin' })
      .expect(201);
    const inviteToken = (inviteRes.body as { data: { invite_token: string } }).data.invite_token;
    expect(inviteToken).toBeTruthy();

    // Duplicate pending invite -> 409
    await request(httpServer)
      .post('/api/v1/workspaces/current/invitations')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ email: 'teammate@acme.test', role: 'agent' })
      .expect(409);

    // Accept invitation -> creates new user + active workspace membership
    const acceptRes = await request(httpServer)
      .post('/api/v1/workspaces/invitations/accept')
      .send({
        token: inviteToken,
        full_name: 'Teammate Admin',
        password: 'TeammatePassword#2026',
      })
      .expect(200);
    const acceptData = (acceptRes.body as { data: { user_id: string; member: { id: string } } })
      .data;
    expect(acceptData.user_id).toBeTruthy();

    // Reusing the same invitation token -> 401
    await request(httpServer)
      .post('/api/v1/workspaces/invitations/accept')
      .send({ token: inviteToken })
      .expect(401);

    // Single-owner invariant: cannot demote or disable current owner
    await request(httpServer)
      .patch(`/api/v1/workspaces/current/members/${ownerMember.id}`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ role: 'admin' })
      .expect(422);

    // Ownership transfer -> atomically swaps roles
    const transferRes = await request(httpServer)
      .post('/api/v1/workspaces/current/transfer-ownership')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ target_user_id: acceptData.user_id })
      .expect(200);
    expect(
      (transferRes.body as { data: { workspace: { owner_user_id: string } } }).data.workspace
        .owner_user_id,
    ).toBe(acceptData.user_id);

    const membersAfter = await workspaceRepo.listMembersByWorkspace(ws.id);
    expect(membersAfter.filter((m) => m.role === 'owner')).toHaveLength(1);
    expect(membersAfter.find((m) => m.userId === owner.id)?.role).toBe('admin');

    // WorkspaceStatusGuard: past_due blocks invites (402), allows reads (200)
    await workspaceRepo.updateWorkspace(ws.id, { status: 'past_due' });
    await request(httpServer)
      .get('/api/v1/workspaces/current')
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(200);
    await request(httpServer)
      .post('/api/v1/workspaces/current/invitations')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ email: 'another@acme.test', role: 'agent' })
      .expect(402);

    // WorkspaceStatusGuard: suspended allows read-only (200), blocks mutations (403 workspace_suspended)
    await workspaceRepo.updateWorkspace(ws.id, { status: 'suspended' });
    await request(httpServer)
      .get('/api/v1/workspaces/current')
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(200);
    const suspendedPatch = await request(httpServer)
      .patch('/api/v1/workspaces/current')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ name: 'Should Fail' })
      .expect(403);
    expect((suspendedPatch.body as { error: { code: string } }).error.code).toBe(
      'workspace_suspended',
    );

    // TenantGuard: disabled member is rejected even on active workspace
    await workspaceRepo.updateWorkspace(ws.id, { status: 'active' });
    await workspaceRepo.updateMember(ws.id, ownerMember.id, { status: 'disabled' });
    const disabledRes = await request(httpServer)
      .get('/api/v1/workspaces/current')
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(403);
    expect((disabledRes.body as { error: { code: string } }).error.code).toBe('account_disabled');
  });
});
