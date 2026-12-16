import { randomBytes } from 'node:crypto';
import { Injectable, Inject } from '@nestjs/common';
import type { AuthenticatedUser } from '../../../common/auth/auth-user.types';
import { hashOpaqueToken, signAccessToken } from '../../../common/auth/jwt-token.util';
import { AppConfigService } from '../../../common/config/app-config.service';
import { AppError } from '../../../common/errors/app-error.util';
import type { SupportAccessPort } from '../../../common/tenancy/support-access.port';
import { AuthService } from '../../auth';
import { USER_REPOSITORY, type UserRepository } from '../../users';
import { WORKSPACE_REPOSITORY, type WorkspaceRepository } from '../../workspaces';
import {
  PLATFORM_REPOSITORY,
  type AdminActor,
  type PlatformRepository,
} from '../domain/platform.repository';
import {
  SUPPORT_SESSIONS,
  type SupportMode,
  type SupportSession,
  type SupportSessionRepository,
} from '../domain/support-session.repository';
import { platformAddress } from './platform-address.util';

type Confirmation = { reason: string; confirm_elevation?: boolean };
type StartSupport = Confirmation & { mode: SupportMode; ticket_ref?: string };

function expiry(role: SupportSession['role'], mode: SupportMode, confirmed?: boolean) {
  const needsConfirmation = role === 'support' && mode === 'elevated';
  if (needsConfirmation && !confirmed)
    throw new AppError('forbidden', 'Confirm elevated support access');
  return new Date(Date.now() + (needsConfirmation ? 30 : 60) * 60000);
}

function summary(session: SupportSession) {
  return {
    id: session.id,
    workspace_id: session.workspaceId,
    mode: session.mode,
    ticket_ref: session.ticketRef,
    version: session.version,
    started_at: session.startedAt.toISOString(),
    expires_at: session.expiresAt.toISOString(),
    ended_at: session.endedAt?.toISOString() ?? null,
  };
}

function active(session: SupportSession | null): session is SupportSession {
  return !!session && !session.endedAt && session.expiresAt.getTime() > Date.now();
}

@Injectable()
export class SupportSessionService implements SupportAccessPort {
  constructor(
    @Inject(SUPPORT_SESSIONS) private readonly sessions: SupportSessionRepository,
    @Inject(PLATFORM_REPOSITORY) private readonly audit: PlatformRepository,
    @Inject(WORKSPACE_REPOSITORY) private readonly workspaces: WorkspaceRepository,
    @Inject(USER_REPOSITORY) private readonly users: UserRepository,
    private readonly auth: AuthService,
    private readonly config: AppConfigService,
  ) {}

  async start(
    actor: AdminActor,
    user: AuthenticatedUser,
    workspaceId: string,
    input: StartSupport,
  ) {
    const role = actor.role;
    if (role !== 'support' && role !== 'super_admin')
      throw new AppError('forbidden', 'Support role required');
    const familyHash = hashOpaqueToken(user.sid);
    const result = await this.audit.execute(
      {
        actor,
        action: 'support_sessions.start',
        targetId: workspaceId,
        reason: input.reason,
        input: { ...input, familyHash },
      },
      async () => {
        const workspace = await this.workspace(workspaceId);
        const session: SupportSession = {
          id: randomBytes(12).toString('hex'),
          workspaceId: workspace.id,
          actorId: actor.id,
          role,
          familyHash,
          reason: input.reason,
          ticketRef: input.ticket_ref,
          mode: input.mode,
          version: 1,
          startedAt: new Date(),
          endedAt: null,
          expiresAt: expiry(role, input.mode, input.confirm_elevation),
        };
        await this.sessions.create(session);
        return { before: null, after: summary(session), workspaceId: workspace.id };
      },
    );
    return this.issue(user, result);
  }

  async change(
    actor: AdminActor,
    user: AuthenticatedUser,
    id: string,
    operation: 'extend' | 'end',
    input: Confirmation,
  ) {
    const familyHash = hashOpaqueToken(user.sid);
    const result = await this.audit.execute(
      {
        actor,
        action: 'support_sessions.' + operation,
        targetId: id,
        reason: input.reason,
        input: { ...input, familyHash },
      },
      async () => {
        const previous = await this.sessions.find(id);
        if (!active(previous))
          throw new AppError('version_conflict', 'Support session ended or expired');
        if (
          previous.actorId !== actor.id ||
          previous.familyHash !== familyHash ||
          previous.role !== actor.role
        ) {
          throw new AppError('forbidden', 'Support access belongs to another session');
        }
        const ending = operation === 'end';
        if (!ending) await this.workspace(previous.workspaceId);
        const until = ending
          ? previous.expiresAt
          : expiry(previous.role, previous.mode, input.confirm_elevation);
        const updated = await this.sessions.rotate(previous, until, ending ? new Date() : null);
        return {
          before: summary(previous),
          after: summary(updated),
          workspaceId: previous.workspaceId,
        };
      },
    );
    return operation === 'end' ? result : this.issue(user, result);
  }

  // The immutable audit record is also the idempotency result. Only mint a
  // bearer token for the version that is still live after the transaction.
  private async issue(user: AuthenticatedUser, result: Record<string, unknown>) {
    const session = await this.sessions.find(String(result.id));
    if (
      !active(session) ||
      session.version !== result.version ||
      session.familyHash !== hashOpaqueToken(user.sid) ||
      session.actorId !== user.id ||
      session.role !== user.platformRole
    ) {
      throw new AppError('version_conflict', 'Support session is no longer current');
    }
    const staff = await this.staff(session, user);
    const ttlSeconds = Math.floor((session.expiresAt.getTime() - Date.now()) / 1000);
    if (ttlSeconds < 1) throw new AppError('version_conflict', 'Support session expired');
    const access_token = signAccessToken({
      userId: user.id,
      role: 'admin',
      sid: user.sid,
      secret: this.config.get('JWT_ACCESS_SECRET'),
      ttlSeconds,
      workspaceId: session.workspaceId,
      workspaceRole: session.mode === 'read_only' ? 'viewer' : 'admin',
      sessionVersion: staff.sessionVersion,
      impersonatedBy: user.id,
      supportSessionId: session.id,
      supportVersion: session.version,
      supportMode: session.mode,
    });
    return { ...summary(session), access_token };
  }

  async validate(user: AuthenticatedUser, address?: string) {
    platformAddress(this.config, address);
    const session = user.supportSessionId ? await this.sessions.find(user.supportSessionId) : null;
    if (
      !active(session) ||
      user.platformRole ||
      session.actorId !== user.id ||
      user.impersonatedBy !== user.id ||
      session.familyHash !== hashOpaqueToken(user.sid) ||
      session.version !== user.supportVersion ||
      session.mode !== user.supportMode ||
      session.workspaceId !== user.workspaceId
    ) {
      throw new AppError('unauthenticated', 'Invalid or expired support session');
    }
    await this.staff(session, user);
    const workspace = await this.workspace(session.workspaceId);
    return { status: workspace.status, slug: workspace.slug };
  }

  private async workspace(id: string) {
    const workspace = await this.workspaces.findWorkspaceById(id);
    if (!workspace || workspace.status === 'deleted')
      throw new AppError('workspace_not_found', 'Workspace not found');
    return workspace;
  }

  private async staff(session: SupportSession, user: AuthenticatedUser) {
    const staff = await this.users.findById(user.id);
    if (
      !staff?.twoFactor.isEnabled ||
      staff.status !== 'active' ||
      staff.platformRole !== session.role ||
      !(await this.auth.hasPlatformSession({ ...user, platformRole: session.role }))
    ) {
      throw new AppError('unauthenticated', 'Support access revoked');
    }
    return staff;
  }
}
