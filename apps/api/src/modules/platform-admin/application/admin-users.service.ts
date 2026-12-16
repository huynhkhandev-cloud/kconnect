import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { AppError } from '../../../common/errors/app-error.util';
import {
  DOMAIN_EVENTS,
  type UserSessionsRevokedEvent,
} from '../../../common/events/domain-events.constants';
import { AuthService } from '../../auth';
import {
  USER_REPOSITORY,
  type UserRepository,
  type ListUsersFilter,
  type UserEntity,
} from '../../users';
import { WORKSPACE_REPOSITORY, type WorkspaceRepository } from '../../workspaces';
import {
  PLATFORM_REPOSITORY,
  type AdminActor,
  type PlatformRepository,
} from '../domain/platform.repository';

type UserAction = 'enable' | 'disable' | 'force_logout' | 'reset_password' | 'reset_2fa';

function account(user: UserEntity) {
  return { user_id: user.id, status: user.status, two_factor_enabled: user.twoFactor.isEnabled };
}

@Injectable()
export class AdminUsersService {
  constructor(
    @Inject(PLATFORM_REPOSITORY) private readonly audit: PlatformRepository,
    @Inject(USER_REPOSITORY) private readonly users: UserRepository,
    @Inject(WORKSPACE_REPOSITORY) private readonly workspaces: WorkspaceRepository,
    private readonly auth: AuthService,
    private readonly events: EventEmitter2,
  ) {}

  async list(query: ListUsersFilter) {
    const byId = query.q && /^[a-f0-9]{24}$/i.test(query.q);
    const result = await this.users.list(
      byId && query.q ? { ...query, userIds: [query.q], q: undefined } : query,
    );
    const invitations = await this.workspaces.listPendingInvitationsForEmails(
      result.items.map((user) => user.email),
      new Date(),
    );
    const items = await Promise.all(
      result.items.map(async (user) => {
        const memberships = await this.workspaces.listMembershipsByUser(user.id);
        return {
          id: user.id,
          email: user.email,
          full_name: user.fullName,
          platform_role: user.platformRole,
          status: user.status,
          last_login_at: user.lastLoginAt,
          two_factor_enabled: user.twoFactor.isEnabled,
          invitations: invitations
            .filter((row) => row.email === user.email)
            .map((row) => ({
              workspace_id: row.workspaceId,
              role: row.role,
              expires_at: row.expiresAt,
            })),
          memberships: memberships.map((member) => ({
            workspace_id: member.workspaceId,
            role: member.role,
            status: member.status,
          })),
        };
      }),
    );
    return { ...result, items };
  }

  act(actor: AdminActor, targetId: string, action: UserAction, reason: string) {
    return this.audit.execute(
      { actor, targetId, action: 'users.' + action, reason, input: {} },
      async () => {
        const user = await this.users.findById(targetId);
        if (!user) throw new AppError('user_not_found', 'User not found');
        if (actor.id === targetId || (user.platformRole && actor.role !== 'super_admin')) {
          throw new AppError('forbidden', 'This account is outside your administration scope');
        }
        const before = account(user);
        if (action === 'reset_password') {
          if (user.status !== 'active')
            throw new AppError(
              'business_rule_violated',
              'Password reset requires an active account',
            );
          return {
            before,
            after: { ...before, reset_requested: true },
            onCommit: () =>
              this.auth.forgotPassword(
                { email: user.email },
                { ip: actor.ip, requestId: actor.requestId, userAgent: actor.userAgent },
              ),
          };
        }
        if (user.status === 'invited' || (action === 'enable' && user.status !== 'disabled')) {
          throw new AppError('business_rule_violated', 'Invalid account status transition');
        }
        const status =
          action === 'disable' ? 'disabled' : action === 'enable' ? 'active' : user.status;
        const updated = await this.users.update(targetId, { status, sessionVersion: randomUUID() });
        if (!updated) throw new AppError('user_not_found', 'User not found');
        if (action === 'reset_2fa') {
          await this.users.updateTwoFactor(targetId, {
            isEnabled: false,
            secretEncrypted: null,
            recoveryCodeHashes: [],
          });
        }
        await this.auth.revokePlatformSessions(targetId);
        const event: UserSessionsRevokedEvent = {
          userId: targetId,
          reason: action === 'disable' ? 'disabled' : 'logout_all',
        };
        return {
          before,
          after: {
            ...account(updated),
            two_factor_enabled: action === 'reset_2fa' ? false : updated.twoFactor.isEnabled,
            sessions_revoked: true,
          },
          onCommit: () => this.events.emitAsync(DOMAIN_EVENTS.USER_SESSIONS_REVOKED, event),
        };
      },
    );
  }
}
