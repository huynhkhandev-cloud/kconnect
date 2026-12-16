import { EventEmitter2 } from '@nestjs/event-emitter';
import { DOMAIN_EVENTS } from '../../../common/events/domain-events.constants';
import { Logger } from '@nestjs/common';
import { resolveRequestId, type RequestWithId } from '../../../common/logging/logging.config';
import type { SupportRequest } from '../../../common/tenancy/support-access.port';
import { SupportPolicyService } from './support-policy.service';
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
    private readonly policy: SupportPolicyService,
    private readonly events: EventEmitter2,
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
        const permitted = this.policy.permits(workspace, session);
        if (permitted) await this.sessions.create(session);
        return {
          before: null,
          after: permitted
            ? summary(session)
            : { approval_required: true, mode: session.mode, ticket_ref: session.ticketRef },
          workspaceId: workspace.id,
          supportSessionId: session.id,
          onCommit: () => this.policy.notify(workspace, session, !permitted),
        };
      },
    );
    if (result.approval_required)
      throw new AppError('forbidden', 'Workspace owner approval requested. Retry after approval.');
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
        if (!ending && !this.policy.permits(await this.workspace(previous.workspaceId), previous)) {
          throw new AppError('forbidden', 'Workspace owner approval required');
        }
        const until = ending
          ? previous.expiresAt
          : expiry(previous.role, previous.mode, input.confirm_elevation);
        const updated = await this.sessions.rotate(previous, until, ending ? new Date() : null);
        return {
          supportSessionId: previous.id,
          before: summary(previous),
          after: summary(updated),
          onCommit: async () => {
            await this.events.emitAsync(DOMAIN_EVENTS.SUPPORT_SESSION_CHANGED, {
              workspaceId: previous.workspaceId,
              id: previous.id,
              version: previous.version,
            });
          },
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

  private async liveSession(user: AuthenticatedUser) {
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
    return { session, workspace };
  }

  async validateSocket(user: AuthenticatedUser, address: string, userAgent: string | null) {
    const ip = platformAddress(this.config, address);
    const { session, workspace } = await this.liveSession(user);
    const approved = this.policy.permits(workspace, session);
    const details = {
      mode: session.mode,
      method: 'CONNECT',
      resource: '/agent',
      outcome: approved ? 'success' : 'denied',
      count: 0,
    };
    await this.audit.execute(
      {
        actor: { id: user.id, role: session.role, ip, userAgent, requestId: resolveRequestId() },
        reason: session.reason,
        action: 'support_sessions.read',
        targetId: session.id,
        input: details,
      },
      () =>
        Promise.resolve({
          before: null,
          after: details,
          workspaceId: workspace.id,
          supportSessionId: session.id,
        }),
    );
    if (!approved) throw new AppError('forbidden', 'Workspace owner approval required');
  }

  async validate(user: AuthenticatedUser, request: SupportRequest) {
    const ip = platformAddress(this.config, request.ip);
    const { session, workspace } = await this.liveSession(user);
    const route = request.route as { path?: string } | undefined;
    const resource = route?.path ?? 'unknown';
    const actor: AdminActor = {
      id: user.id,
      role: session.role,
      ip,
      userAgent: request.get('User-Agent') ?? null,
      requestId: (request as RequestWithId).requestId ?? resolveRequestId(),
    };
    const action = ['GET', 'HEAD'].includes(request.method)
      ? 'support_sessions.read'
      : 'support_sessions.write';
    let recorded = false;
    request.supportAudit = async (outcome, count) => {
      if (recorded) return;
      recorded = true;
      const details = {
        mode: session.mode,
        method: request.method,
        resource,
        resource_id:
          typeof request.params.id === 'string' && /^[a-f0-9]{24}$/i.test(request.params.id)
            ? request.params.id
            : null,
        outcome,
        count,
      };
      await this.audit.execute(
        { actor, reason: session.reason, action, targetId: session.id, input: details },
        () =>
          Promise.resolve({
            before: null,
            after: details,
            workspaceId: workspace.id,
            supportSessionId: session.id,
          }),
      );
    };
    // Later workspace or role guards can reject before Nest invokes interceptors.
    request.res?.once('finish', () => {
      if (!recorded)
        void request
          .supportAudit?.('denied', 0)
          .catch(() => Logger.error('Failed to record support denial', SupportSessionService.name));
    });
    return {
      status: workspace.status,
      slug: workspace.slug,
      approved: this.policy.permits(workspace, session),
      allowReplyAsSelf: workspace.supportPolicy?.allow_support_to_reply === true,
    };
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
