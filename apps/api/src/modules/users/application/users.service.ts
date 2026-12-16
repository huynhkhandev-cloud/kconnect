import { Inject, Injectable, Optional } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import type {
  CreateUserRequest,
  ListUsersQuery,
  UpdateUserRequest,
  UserAvailability,
} from '@kconnect/shared';
import type { AuthenticatedUser } from '../../../common/auth/auth-user.types';
import type {
  AuthUserLookupPort,
  AuthUserSnapshot,
} from '../../../common/auth/auth-user-lookup.port';
import {
  TEAM_MEMBERSHIP_LOOKUP,
  type TeamMembershipLookupPort,
} from '../../../common/auth/team-membership-lookup.port';
import { AppError } from '../../../common/errors/app-error.util';
import {
  DOMAIN_EVENTS,
  type AuditRecordEvent,
  type UserCapacityChangedEvent,
  type UserDisabledEvent,
  type UserInvitedEvent,
  type UserPresenceChangedEvent,
  type UserSessionsRevokedEvent,
} from '../../../common/events/domain-events.constants';
import type {
  LoginFailureResult,
  PaginatedUsersResult,
  UpdateUserRecordInput,
  UpdateUserTwoFactorInput,
  UserEntity,
} from '../domain/user.entity';
import { USER_REPOSITORY, type UserRepository } from '../domain/user.repository';

export interface RequestAuditContext {
  ip?: string | null;
  userAgent?: string | null;
  requestId?: string | null;
}

@Injectable()
export class UsersService implements AuthUserLookupPort {
  constructor(
    @Inject(USER_REPOSITORY)
    private readonly users: UserRepository,
    private readonly eventEmitter: EventEmitter2,
    @Optional()
    @Inject(TEAM_MEMBERSHIP_LOOKUP)
    private readonly teamMemberships?: TeamMembershipLookupPort,
  ) {}

  async findAuthSnapshotById(userId: string): Promise<AuthUserSnapshot | null> {
    const user = await this.users.findById(userId);
    if (!user) {
      return null;
    }

    const memberships = this.teamMemberships
      ? await this.teamMemberships.findMembershipsByUserId(user.id)
      : [];

    return {
      id: user.id,
      role: user.role,
      status: user.status,
      teamMemberships: memberships,
      sessionVersion: user.sessionVersion,
    };
  }

  async findByEmail(email: string): Promise<UserEntity | null> {
    return this.users.findByEmail(email);
  }

  async findById(id: string): Promise<UserEntity | null> {
    return this.users.findById(id);
  }

  async findByIds(ids: string[]): Promise<UserEntity[]> {
    return this.users.findByIds(ids);
  }

  async getUserById(id: string): Promise<UserEntity> {
    const user = await this.users.findById(id);
    if (!user) {
      throw new AppError('user_not_found', 'User not found');
    }
    return user;
  }

  async listUsers(query: ListUsersQuery): Promise<PaginatedUsersResult> {
    let userIds: string[] | undefined;
    if (query.team_id) {
      userIds = this.teamMemberships
        ? await this.teamMemberships.findUserIdsByTeamId(query.team_id)
        : [];
    }

    return this.users.list({
      role: query.role,
      status: query.status,
      availability: query.availability,
      userIds,
      q: query.q,
      page: query.page,
      limit: query.limit,
    });
  }

  async createUser(
    input: CreateUserRequest,
    actor: AuthenticatedUser,
    ctx: RequestAuditContext = {},
  ): Promise<UserEntity> {
    const created = await this.users.create({
      email: input.email,
      fullName: input.full_name,
      role: input.role,
      status: 'invited',
      passwordHash: null,
      maxConcurrentTickets: input.max_concurrent_tickets,
      locale: input.locale,
      timeZone: input.time_zone,
    });

    if (input.team_ids && input.team_ids.length > 0 && this.teamMemberships) {
      await this.teamMemberships.assignUserToTeams(created.id, input.team_ids);
    }

    await this.eventEmitter.emitAsync(DOMAIN_EVENTS.USER_INVITED, {
      userId: created.id,
      email: created.email,
      fullName: created.fullName,
      invitedByUserId: actor.id,
      requestId: ctx.requestId ?? null,
    } satisfies UserInvitedEvent);

    await this.emitAudit({
      actorType: 'user',
      actorId: actor.id,
      action: 'user.created',
      entityType: 'user',
      entityId: created.id,
      changes: {
        before: null,
        after: {
          email: created.email,
          full_name: created.fullName,
          role: created.role,
          status: created.status,
        },
      },
      ...ctx,
    });

    return created;
  }

  async updateUser(
    id: string,
    input: UpdateUserRequest,
    actor: AuthenticatedUser,
    ctx: RequestAuditContext = {},
  ): Promise<UserEntity> {
    const isAdmin = actor.role === 'admin';
    const isSelf = actor.id === id;

    if (!isAdmin) {
      if (!isSelf) {
        throw new AppError('forbidden', 'You can only update your own profile');
      }
      if (
        input.role !== undefined ||
        input.status !== undefined ||
        input.max_concurrent_tickets !== undefined
      ) {
        throw new AppError('forbidden', 'Only administrators can change role, status, or capacity');
      }
    }

    const existing = await this.users.findById(id);
    if (!existing) {
      throw new AppError('user_not_found', 'User not found');
    }

    const patch: UpdateUserRecordInput = {};
    if (input.full_name !== undefined) patch.fullName = input.full_name;
    if (input.avatar_url !== undefined) patch.avatarUrl = input.avatar_url;
    if (input.skills !== undefined) patch.skills = input.skills;
    if (input.languages !== undefined) patch.languages = input.languages;
    if (input.locale !== undefined) patch.locale = input.locale;
    if (input.time_zone !== undefined) patch.timeZone = input.time_zone;

    if (isAdmin) {
      if (input.role !== undefined) patch.role = input.role;
      if (input.status !== undefined) patch.status = input.status;
      if (input.max_concurrent_tickets !== undefined) {
        patch.maxConcurrentTickets = input.max_concurrent_tickets;
      }
    }

    const updated = await this.users.update(id, patch);
    if (!updated) {
      throw new AppError('user_not_found', 'User not found');
    }

    const roleChanged = input.role !== undefined && input.role !== existing.role;
    const becameDisabled = input.status === 'disabled' && existing.status !== 'disabled';

    if (roleChanged) {
      await this.eventEmitter.emitAsync(DOMAIN_EVENTS.USER_SESSIONS_REVOKED, {
        userId: updated.id,
        reason: 'role_changed',
      } satisfies UserSessionsRevokedEvent);

      await this.emitAudit({
        actorType: 'user',
        actorId: actor.id,
        action: 'user.role_changed',
        entityType: 'user',
        entityId: updated.id,
        changes: {
          before: { role: existing.role },
          after: { role: updated.role },
        },
        ...ctx,
      });
    }

    if (becameDisabled) {
      await this.eventEmitter.emitAsync(DOMAIN_EVENTS.USER_SESSIONS_REVOKED, {
        userId: updated.id,
        reason: 'disabled',
      } satisfies UserSessionsRevokedEvent);

      await this.eventEmitter.emitAsync(DOMAIN_EVENTS.USER_DISABLED, {
        userId: updated.id,
        disabledByUserId: actor.id,
      } satisfies UserDisabledEvent);

      await this.emitAudit({
        actorType: 'user',
        actorId: actor.id,
        action: 'user.disabled',
        entityType: 'user',
        entityId: updated.id,
        changes: {
          before: { status: existing.status },
          after: { status: 'disabled' },
        },
        ...ctx,
      });
    }

    if (
      input.max_concurrent_tickets !== undefined &&
      input.max_concurrent_tickets !== existing.maxConcurrentTickets
    ) {
      await this.eventEmitter.emitAsync(DOMAIN_EVENTS.USER_CAPACITY_CHANGED, {
        userId: updated.id,
        previousMaxConcurrentTickets: existing.maxConcurrentTickets,
        maxConcurrentTickets: updated.maxConcurrentTickets,
      } satisfies UserCapacityChangedEvent);
    }

    return updated;
  }

  async disableUser(
    id: string,
    actor: AuthenticatedUser,
    ctx: RequestAuditContext = {},
  ): Promise<UserEntity> {
    if (actor.id === id) {
      throw new AppError(
        'business_rule_violated',
        'Administrators cannot disable their own account',
      );
    }

    const existing = await this.users.findById(id);
    if (!existing) {
      throw new AppError('user_not_found', 'User not found');
    }

    const now = new Date();
    const updated = await this.users.update(id, {
      status: 'disabled',
      availability: 'offline',
      availabilityChangedAt: now,
    });
    if (!updated) {
      throw new AppError('user_not_found', 'User not found');
    }

    await this.eventEmitter.emitAsync(DOMAIN_EVENTS.USER_SESSIONS_REVOKED, {
      userId: updated.id,
      reason: 'disabled',
    } satisfies UserSessionsRevokedEvent);

    await this.eventEmitter.emitAsync(DOMAIN_EVENTS.USER_DISABLED, {
      userId: updated.id,
      disabledByUserId: actor.id,
    } satisfies UserDisabledEvent);

    await this.emitAudit({
      actorType: 'user',
      actorId: actor.id,
      action: 'user.disabled',
      entityType: 'user',
      entityId: updated.id,
      changes: {
        before: { status: existing.status },
        after: { status: 'disabled' },
      },
      ...ctx,
    });

    return updated;
  }

  async enableUser(
    id: string,
    actor: AuthenticatedUser,
    ctx: RequestAuditContext = {},
  ): Promise<UserEntity> {
    const existing = await this.users.findById(id);
    if (!existing) {
      throw new AppError('user_not_found', 'User not found');
    }

    const targetStatus = existing.passwordHash ? 'active' : 'invited';
    const updated = await this.users.update(id, {
      status: targetStatus,
      failedLoginCount: 0,
      lockedUntil: null,
    });
    if (!updated) {
      throw new AppError('user_not_found', 'User not found');
    }

    await this.emitAudit({
      actorType: 'user',
      actorId: actor.id,
      action: 'user.enabled',
      entityType: 'user',
      entityId: updated.id,
      changes: {
        before: { status: existing.status },
        after: { status: targetStatus },
      },
      ...ctx,
    });

    return updated;
  }

  async updateMyAvailability(
    actor: AuthenticatedUser,
    availability: UserAvailability,
  ): Promise<UserEntity> {
    const existing = await this.users.findById(actor.id);
    if (!existing) {
      throw new AppError('user_not_found', 'User not found');
    }

    const now = new Date();
    const updated = await this.users.updateAvailability(actor.id, availability, now);
    if (!updated) {
      throw new AppError('user_not_found', 'User not found');
    }

    await this.eventEmitter.emitAsync(DOMAIN_EVENTS.USER_PRESENCE_CHANGED, {
      userId: updated.id,
      previousAvailability: existing.availability,
      availability: updated.availability,
      changedAt: now,
    } satisfies UserPresenceChangedEvent);

    return updated;
  }

  async recordLoginFailure(
    userId: string,
    maxFailures: number,
    lockDurationMs: number,
    now: Date,
  ): Promise<LoginFailureResult | null> {
    return this.users.recordLoginFailure(userId, maxFailures, lockDurationMs, now);
  }

  async recordLoginSuccess(
    userId: string,
    now: Date,
    upgradedPasswordHash?: string,
  ): Promise<void> {
    await this.users.recordLoginSuccess(userId, now, upgradedPasswordHash);
  }

  async setPasswordAndActivate(
    userId: string,
    passwordHash: string,
    fullName?: string,
  ): Promise<UserEntity | null> {
    return this.users.setPasswordAndActivate(userId, passwordHash, fullName);
  }

  async updateTwoFactor(
    userId: string,
    patch: UpdateUserTwoFactorInput,
  ): Promise<UserEntity | null> {
    return this.users.updateTwoFactor(userId, patch);
  }

  async consumeRecoveryCodeHash(userId: string, hash: string): Promise<boolean> {
    return this.users.consumeRecoveryCodeHash(userId, hash);
  }

  private async emitAudit(event: AuditRecordEvent): Promise<void> {
    await this.eventEmitter.emitAsync(DOMAIN_EVENTS.AUDIT_RECORD, event);
  }
}
