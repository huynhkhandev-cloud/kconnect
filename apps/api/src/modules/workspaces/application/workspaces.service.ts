import { PlatformScope } from '../../../common/tenancy/platform-scope.util';
import {
  CHANNEL_REPOSITORY,
  type ChannelRepository,
  isOriginAllowedForChannel,
} from '../../channels';
import { Inject, Injectable, Optional } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import type {
  AcceptWorkspaceInvitationRequest,
  CreateWorkspaceInvitationRequest,
  TransferOwnershipRequest,
  UpdateWorkspaceMemberRequest,
  UpdateWorkspaceRequest,
  UserAvailability,
  WorkspaceDto,
  WorkspaceInvitationDto,
  WorkspaceMemberDto,
  WorkspaceMembershipSummary,
  WorkspaceStatus,
} from '@kconnect/shared';
import type { AuthenticatedUser } from '../../../common/auth/auth-user.types';
import { generateOpaqueToken, hashOpaqueToken } from '../../../common/auth/jwt-token.util';
import { AppConfigService } from '../../../common/config/app-config.service';
import { AppError } from '../../../common/errors/app-error.util';
import {
  DOMAIN_EVENTS,
  type AuditRecordEvent,
  type UserSessionsRevokedEvent,
} from '../../../common/events/domain-events.constants';
import { MAIL_PORT, type MailPort } from '../../../common/mail/mail.port';
import { TenantContext } from '../../../common/tenancy/tenant-context.util';
import type {
  ResolvedTenantMembership,
  TenantLookupPort,
} from '../../../common/tenancy/tenant-lookup.port';
import { PasswordHasherService } from '../../auth';
import {
  normalizeEmail,
  USER_REPOSITORY,
  type RequestAuditContext,
  type UserRepository,
} from '../../users';
import {
  isWorkspaceAdminRole,
  type WorkspaceEntity,
  type WorkspaceInvitationEntity,
  type WorkspaceMemberEntity,
} from '../domain/workspace.entity';
import {
  SEAT_LIMIT_CHECKER,
  WORKSPACE_REPOSITORY,
  type SeatLimitCheckerPort,
  type WorkspaceRepository,
} from '../domain/workspace.repository';

export const WORKSPACE_INVITATION_TTL_MS = 48 * 60 * 60 * 1000;

export function presentWorkspace(entity: WorkspaceEntity): WorkspaceDto {
  return {
    id: entity.id,
    name: entity.name,
    slug: entity.slug,
    status: entity.status,
    owner_user_id: entity.ownerUserId,
    plan_id: entity.planId,
    subscription_id: entity.subscriptionId,
    locale: entity.locale,
    time_zone: entity.timeZone,
    billing_profile: entity.billingProfile,
    storage_prefix: entity.storagePrefix,
    credit_balance: entity.creditBalance,
    suspended_reason: entity.suspendedReason,
    suspended_at: entity.suspendedAt ? entity.suspendedAt.toISOString() : null,
    deleted_at: entity.deletedAt ? entity.deletedAt.toISOString() : null,
    purge_after: entity.purgeAfter ? entity.purgeAfter.toISOString() : null,
    created_at: entity.createdAt.toISOString(),
    updated_at: entity.updatedAt.toISOString(),
    version: entity.version,
  };
}

export function presentWorkspaceMember(
  entity: WorkspaceMemberEntity,
  userInfo?: { email: string; fullName: string },
): WorkspaceMemberDto {
  return {
    id: entity.id,
    workspace_id: entity.workspaceId,
    user_id: entity.userId,
    ...(userInfo ? { email: userInfo.email, full_name: userInfo.fullName } : {}),
    role: entity.role,
    status: entity.status,
    availability: entity.availability,
    max_concurrent_tickets: entity.maxConcurrentTickets,
    open_ticket_count: entity.openTicketCount,
    skills: entity.skills,
    languages: entity.languages,
    last_assigned_at: entity.lastAssignedAt ? entity.lastAssignedAt.toISOString() : null,
    created_at: entity.createdAt.toISOString(),
    updated_at: entity.updatedAt.toISOString(),
  };
}

export function presentWorkspaceInvitation(
  entity: WorkspaceInvitationEntity,
): WorkspaceInvitationDto {
  return {
    id: entity.id,
    workspace_id: entity.workspaceId,
    email: entity.email,
    role: entity.role,
    invited_by: entity.invitedBy,
    expires_at: entity.expiresAt.toISOString(),
    accepted_at: entity.acceptedAt ? entity.acceptedAt.toISOString() : null,
    created_at: entity.createdAt.toISOString(),
  };
}

@Injectable()
export class WorkspacesService implements TenantLookupPort {
  private readonly passwordHasher = new PasswordHasherService();

  constructor(
    @Inject(WORKSPACE_REPOSITORY)
    private readonly repo: WorkspaceRepository,
    @Inject(USER_REPOSITORY)
    private readonly users: UserRepository,
    @Inject(MAIL_PORT)
    private readonly mailPort: MailPort,
    private readonly config: AppConfigService,
    private readonly eventEmitter: EventEmitter2,
    @Inject(CHANNEL_REPOSITORY) private readonly channels: ChannelRepository,
    @Optional()
    @Inject(SEAT_LIMIT_CHECKER)
    private readonly seatLimitChecker?: SeatLimitCheckerPort,
  ) {}

  async resolveWidgetChannel(
    publicToken: string | undefined,
    signedChannelId?: string,
    http?: { origin?: string | null; onAllowedOrigin?: (origin: string | null) => void },
  ) {
    const channel = await PlatformScope.run('Resolve widget by channel token', async () => {
      // A pre-rollout session can recover its public token from its signed channel id.
      const token =
        publicToken ??
        (signedChannelId
          ? (await this.channels.findById(signedChannelId))?.publicToken
          : undefined);
      return token ? this.channels.findActiveByPublicToken(token) : null;
    });
    if (!channel || (signedChannelId && channel.id !== signedChannelId)) {
      if (signedChannelId)
        throw new AppError('unauthenticated', 'Widget session does not match this channel');
      throw new AppError('channel_not_found', 'Channel not found or inactive');
    }
    // Let HTTP callers validate the origin and set CORS headers before a suspension response.
    if (http) {
      const origin = http.origin?.trim() || null;
      if (origin && !isOriginAllowedForChannel(channel, origin))
        throw new AppError(
          'origin_not_allowed',
          'Request origin is not permitted for this channel',
        );
      http.onAllowedOrigin?.(origin);
    }
    return { channel, tenant: await this.widgetTenant(channel.workspaceId) };
  }

  async resolveDefaultHelpCenter() {
    const workspace = await this.repo.findWorkspaceBySlug(
      this.config.get('DEFAULT_WORKSPACE_SLUG'),
    );
    if (!workspace) throw new AppError('not_found', 'Help center unavailable');
    const tenant = await this.widgetTenant(workspace.id);
    if (!tenant) throw new AppError('not_found', 'Help center unavailable');
    return tenant;
  }

  async resolveWidgetWorkspace(channelId: string) {
    const channel = await PlatformScope.run('Resolve signed widget channel', () =>
      this.channels.findById(channelId),
    );
    if (!channel?.isActive) throw new AppError('not_found', 'Channel not found');
    return this.widgetTenant(channel.workspaceId);
  }

  private async widgetTenant(workspaceId?: string) {
    if (!workspaceId) {
      if (this.config.get('FEATURE_MULTI_TENANT'))
        throw new AppError('not_found', 'Channel not found');
      return null;
    }
    const status = await this.findWorkspaceStatus(workspaceId);
    if (status === 'suspended')
      throw new AppError('workspace_suspended', 'Chat is temporarily unavailable');
    if (!status || status === 'deleted') throw new AppError('not_found', 'Channel not found');
    return { workspaceId, workspaceStatus: status, source: 'widget' as const };
  }

  async forEachJobWorkspace(reason: string, work: (workspaceId: string) => Promise<void>) {
    await PlatformScope.run(reason, async () => {
      const limit = 100;
      for (let page = 1; ; page++) {
        const { items, total } = await this.repo.listWorkspaces({ page, limit });
        for (const workspace of items) {
          if (workspace.status === 'deleted') continue;
          await TenantContext.run(
            { workspaceId: workspace.id, workspaceStatus: workspace.status, source: 'job' },
            () => work(workspace.id),
          );
        }
        if (page * limit >= total) break;
      }
    });
  }

  // ---- TenantLookupPort implementation ----

  async hasOnlineMember(workspaceId: string, userIds?: string[]) {
    const team = userIds ? new Set(userIds) : null;
    const members = await this.repo.listMembersByWorkspace(workspaceId);
    const online = members.filter(
      (member) =>
        member.status === 'active' &&
        member.availability === 'online' &&
        (!team || team.has(member.userId)),
    );
    if (!online.length) return false;
    const users = await this.users.findByIds(online.map((member) => member.userId));
    return users.some((user) => user.status === 'active');
  }

  async setMemberAvailability(
    workspaceId: string,
    userId: string,
    next: UserAvailability,
    expected?: UserAvailability,
  ) {
    const member = await this.repo.findMemberByWorkspaceAndUser(workspaceId, userId);
    if (
      !member ||
      member.status !== 'active' ||
      member.availability === next ||
      (expected && member.availability !== expected)
    )
      return null;
    const updated = await this.repo.updateMember(workspaceId, member.id, { availability: next });
    return updated ? member.availability : null;
  }

  async findActiveMembership(
    workspaceId: string,
    userId: string,
  ): Promise<ResolvedTenantMembership | null> {
    const [workspace, member] = await Promise.all([
      this.repo.findWorkspaceById(workspaceId),
      this.repo.findMemberByWorkspaceAndUser(workspaceId, userId),
    ]);
    if (!workspace || !member) {
      return null;
    }
    return {
      workspaceId: workspace.id,
      workspaceSlug: workspace.slug,
      workspaceStatus: workspace.status,
      memberId: member.id,
      role: member.role,
      status: member.status,
    };
  }

  recordWorkspaceLogin(workspaceId: string, now: Date) {
    return this.repo.recordWorkspaceLogin(workspaceId, now);
  }

  async findWorkspaceStatus(workspaceId: string): Promise<WorkspaceStatus | null> {
    const workspace = await this.repo.findWorkspaceById(workspaceId);
    return workspace ? workspace.status : null;
  }

  async findDefaultMembershipForUser(userId: string): Promise<ResolvedTenantMembership | null> {
    const memberships = await this.repo.listMembershipsByUser(userId);
    const activeMemberships = memberships.filter((m) => m.status === 'active');
    if (activeMemberships.length === 0) {
      return null;
    }

    const user = await this.users.findById(userId);
    const preferred =
      (user?.defaultWorkspaceId
        ? activeMemberships.find((m) => m.workspaceId === user.defaultWorkspaceId)
        : undefined) ?? activeMemberships[0]!;

    const workspace = await this.repo.findWorkspaceById(preferred.workspaceId);
    if (!workspace || workspace.status === 'deleted') {
      return null;
    }

    return {
      workspaceId: workspace.id,
      workspaceSlug: workspace.slug,
      workspaceStatus: workspace.status,
      memberId: preferred.id,
      role: preferred.role,
      status: preferred.status,
    };
  }

  // ---- User workspace discovery ----

  async listWorkspacesForUser(userId: string): Promise<WorkspaceMembershipSummary[]> {
    const memberships = await this.repo.listMembershipsByUser(userId);
    const results: WorkspaceMembershipSummary[] = [];

    for (const member of memberships) {
      if (member.status !== 'active') continue;
      const ws = await this.repo.findWorkspaceById(member.workspaceId);
      if (!ws || ws.status === 'deleted') {
        continue;
      }
      results.push({
        member_id: member.id,
        workspace_id: ws.id,
        workspace_name: ws.name,
        workspace_slug: ws.slug,
        workspace_status: ws.status,
        role: member.role,
        status: member.status,
        availability: member.availability,
      });
    }

    return results;
  }

  // ---- Workspace CRUD ----

  async getCurrentWorkspace(actor: AuthenticatedUser): Promise<WorkspaceDto> {
    const workspaceId = this.requireActiveWorkspaceId(actor);
    const ws = await this.repo.findWorkspaceById(workspaceId);
    if (!ws || ws.status === 'deleted') {
      throw new AppError('workspace_not_found', 'Workspace not found');
    }
    return presentWorkspace(ws);
  }

  async updateCurrentWorkspace(
    actor: AuthenticatedUser,
    input: UpdateWorkspaceRequest,
    ctx: RequestAuditContext = {},
  ): Promise<WorkspaceDto> {
    const workspaceId = this.requireActiveWorkspaceId(actor);
    await this.assertWorkspaceAdmin(workspaceId, actor);

    if (actor.supportSessionId && input.billing_profile !== undefined) {
      throw new AppError('forbidden', 'Support sessions cannot update the billing profile');
    }
    const existing = await this.repo.findWorkspaceById(workspaceId);
    if (!existing || existing.status === 'deleted') {
      throw new AppError('workspace_not_found', 'Workspace not found');
    }

    const updated = await this.repo.updateWorkspace(workspaceId, {
      name: input.name,
      locale: input.locale,
      timeZone: input.time_zone,
      billingProfile: input.billing_profile
        ? { ...existing.billingProfile, ...input.billing_profile }
        : undefined,
    });
    if (!updated) {
      throw new AppError('workspace_not_found', 'Workspace not found');
    }

    await this.emitAudit({
      actorType: 'user',
      actorId: actor.id,
      action: 'workspace.updated',
      entityType: 'workspace',
      entityId: workspaceId,
      changes: {
        before: { name: existing.name, locale: existing.locale, time_zone: existing.timeZone },
        after: { name: updated.name, locale: updated.locale, time_zone: updated.timeZone },
      },
      ...ctx,
    });

    return presentWorkspace(updated);
  }

  // ---- Member management ----

  async listCurrentMembers(actor: AuthenticatedUser): Promise<WorkspaceMemberDto[]> {
    const workspaceId = this.requireActiveWorkspaceId(actor);
    const members = await this.repo.listMembersByWorkspace(workspaceId);
    const users = await this.users.findByIds(members.map((m) => m.userId));
    const userMap = new Map(users.map((u) => [u.id, { email: u.email, fullName: u.fullName }]));
    return members.map((m) => presentWorkspaceMember(m, userMap.get(m.userId)));
  }

  async updateMember(
    actor: AuthenticatedUser,
    memberId: string,
    input: UpdateWorkspaceMemberRequest,
    ctx: RequestAuditContext = {},
  ): Promise<WorkspaceMemberDto> {
    const workspaceId = this.requireActiveWorkspaceId(actor);
    await this.assertWorkspaceAdmin(workspaceId, actor);

    const target = await this.repo.findMemberById(workspaceId, memberId);
    if (!target) {
      throw new AppError('not_found', 'Workspace member not found');
    }

    // Single-owner invariant: sole owner cannot be demoted or disabled via member update
    if (target.role === 'owner' && (input.role !== undefined || input.status === 'disabled')) {
      throw new AppError(
        'business_rule_violated',
        'Workspace owner cannot be demoted or disabled; transfer ownership first',
      );
    }

    if (input.status === 'active' && target.status !== 'active' && this.seatLimitChecker) {
      await this.seatLimitChecker.assertSeatAvailable(workspaceId, 1);
    }

    const updated = await this.repo.updateMember(workspaceId, memberId, {
      role: input.role,
      status: input.status,
      availability: input.availability,
      maxConcurrentTickets: input.max_concurrent_tickets,
      skills: input.skills,
      languages: input.languages,
    });
    if (!updated) {
      throw new AppError('not_found', 'Workspace member not found');
    }

    if (input.status === 'disabled' && target.status !== 'disabled') {
      this.eventEmitter.emit(DOMAIN_EVENTS.USER_SESSIONS_REVOKED, {
        userId: target.userId,
        reason: 'disabled',
      } satisfies UserSessionsRevokedEvent);
    }

    await this.emitAudit({
      actorType: 'user',
      actorId: actor.id,
      action: 'workspace.member_updated',
      entityType: 'workspace_member',
      entityId: memberId,
      changes: {
        before: { role: target.role, status: target.status },
        after: { role: updated.role, status: updated.status },
      },
      ...ctx,
    });

    const user = await this.users.findById(updated.userId);
    return presentWorkspaceMember(
      updated,
      user ? { email: user.email, fullName: user.fullName } : undefined,
    );
  }

  // ---- Ownership transfer (T6.2.5) ----

  async transferOwnership(
    actor: AuthenticatedUser,
    input: TransferOwnershipRequest,
    ctx: RequestAuditContext = {},
  ): Promise<{ workspace: WorkspaceDto; new_owner: WorkspaceMemberDto }> {
    const workspaceId = this.requireActiveWorkspaceId(actor);
    const currentMember = await this.repo.findMemberByWorkspaceAndUser(workspaceId, actor.id);
    if (!currentMember || currentMember.role !== 'owner') {
      throw new AppError('forbidden', 'Only the current workspace owner may transfer ownership');
    }
    if (input.target_user_id === actor.id) {
      throw new AppError('business_rule_violated', 'You are already the owner of this workspace');
    }

    const result = await this.repo.transferOwnership(workspaceId, actor.id, input.target_user_id);

    await this.emitAudit({
      actorType: 'user',
      actorId: actor.id,
      action: 'workspace.ownership_transferred',
      entityType: 'workspace',
      entityId: workspaceId,
      changes: {
        before: { owner_user_id: actor.id },
        after: { owner_user_id: input.target_user_id },
      },
      ...ctx,
    });

    const newOwnerUser = await this.users.findById(result.newOwner.userId);
    return {
      workspace: presentWorkspace(result.workspace),
      new_owner: presentWorkspaceMember(
        result.newOwner,
        newOwnerUser ? { email: newOwnerUser.email, fullName: newOwnerUser.fullName } : undefined,
      ),
    };
  }

  // ---- Invitations (T6.2.4) ----

  async createInvitation(
    actor: AuthenticatedUser,
    input: CreateWorkspaceInvitationRequest,
    ctx: RequestAuditContext = {},
  ): Promise<{ invitation: WorkspaceInvitationDto; invite_token?: string }> {
    const workspaceId = this.requireActiveWorkspaceId(actor);
    await this.assertWorkspaceAdmin(workspaceId, actor);

    const workspace = await this.repo.findWorkspaceById(workspaceId);
    if (!workspace || workspace.status === 'deleted') {
      throw new AppError('workspace_not_found', 'Workspace not found');
    }

    // S6.4 / T6.4.3 Email verification gate: require verified email before inviting teammates
    if (!actor.impersonatedBy) {
      const inviter = await this.users.findById(actor.id);
      if (inviter && inviter.emailVerifiedAt === null) {
        throw new AppError(
          'forbidden',
          'Please verify your email address before inviting team members',
        );
      }
    }

    if (this.seatLimitChecker) {
      await this.seatLimitChecker.assertSeatAvailable(workspaceId, 1);
    }

    const email = normalizeEmail(input.email);
    const existingUser = await this.users.findByEmail(email);
    if (existingUser) {
      const existingMember = await this.repo.findMemberByWorkspaceAndUser(
        workspaceId,
        existingUser.id,
      );
      if (existingMember) {
        throw new AppError('duplicate_resource', 'This user is already a member of the workspace');
      }
    }

    const rawToken = generateOpaqueToken(32);
    const tokenHash = hashOpaqueToken(rawToken);
    const expiresAt = new Date(Date.now() + WORKSPACE_INVITATION_TTL_MS);

    const invitation = await this.repo.createInvitation({
      workspaceId,
      email,
      role: input.role,
      tokenHash,
      invitedBy: actor.id,
      expiresAt,
    });

    const inviteUrl = `${this.config.get('DASHBOARD_URL')}/accept-invite?workspace_token=${encodeURIComponent(rawToken)}`;
    await this.mailPort.send({
      to: email,
      subject: `You have been invited to ${workspace.name} on KConnect`,
      text: `You were invited to join "${workspace.name}" as ${input.role}.\n\nAccept within 48 hours:\n${inviteUrl}`,
    });

    await this.emitAudit({
      actorType: 'user',
      actorId: actor.id,
      action: 'workspace.invitation_created',
      entityType: 'workspace_invitation',
      entityId: invitation.id,
      changes: { before: null, after: { email, role: input.role } },
      ...ctx,
    });

    const isTestEnv = this.config.get('NODE_ENV') === 'test';
    return {
      invitation: presentWorkspaceInvitation(invitation),
      ...(isTestEnv ? { invite_token: rawToken } : {}),
    };
  }

  async listPendingInvitations(actor: AuthenticatedUser): Promise<WorkspaceInvitationDto[]> {
    const workspaceId = this.requireActiveWorkspaceId(actor);
    await this.assertWorkspaceAdmin(workspaceId, actor);
    const invites = await this.repo.listPendingInvitations(workspaceId, new Date());
    return invites.map(presentWorkspaceInvitation);
  }

  async revokeInvitation(
    actor: AuthenticatedUser,
    invitationId: string,
    ctx: RequestAuditContext = {},
  ): Promise<{ revoked: true }> {
    const workspaceId = this.requireActiveWorkspaceId(actor);
    await this.assertWorkspaceAdmin(workspaceId, actor);

    const removed = await this.repo.deleteInvitation(workspaceId, invitationId);
    if (!removed) {
      throw new AppError('not_found', 'Invitation not found');
    }

    await this.emitAudit({
      actorType: 'user',
      actorId: actor.id,
      action: 'workspace.invitation_revoked',
      entityType: 'workspace_invitation',
      entityId: invitationId,
      ...ctx,
    });

    return { revoked: true };
  }

  async acceptInvitation(
    input: AcceptWorkspaceInvitationRequest,
    ctx: RequestAuditContext = {},
  ): Promise<{ workspace: WorkspaceDto; member: WorkspaceMemberDto; user_id: string }> {
    const now = new Date();
    const invitation = await this.repo.findInvitationByTokenHash(hashOpaqueToken(input.token));
    if (
      !invitation ||
      invitation.acceptedAt !== null ||
      invitation.expiresAt.getTime() <= now.getTime()
    ) {
      throw new AppError('unauthenticated', 'Workspace invitation is invalid or has expired');
    }

    const workspace = await this.repo.findWorkspaceById(invitation.workspaceId);
    if (!workspace || workspace.status === 'deleted') {
      throw new AppError('workspace_not_found', 'Workspace no longer exists');
    }

    if (this.seatLimitChecker) {
      await this.seatLimitChecker.assertSeatAvailable(workspace.id, 1);
    }

    let user = await this.users.findByEmail(invitation.email);
    if (!user) {
      if (!input.password || !input.full_name) {
        throw new AppError(
          'validation_failed',
          'full_name and password are required to create a new account for this invitation',
        );
      }
      const passwordHash = await this.passwordHasher.hash(input.password);
      user = await this.users.create({
        email: invitation.email,
        fullName: input.full_name,
        role: invitation.role === 'owner' ? 'admin' : invitation.role,
        status: 'active',
        passwordHash,
        defaultWorkspaceId: workspace.id,
        emailVerifiedAt: now,
      });
    } else if (user.status === 'disabled') {
      throw new AppError('account_disabled', 'User account is disabled');
    }

    const accepted = await this.repo.markInvitationAccepted(invitation.id, now);
    if (!accepted) {
      throw new AppError('unauthenticated', 'Workspace invitation has already been used');
    }

    const member = await this.repo.createMember({
      workspaceId: workspace.id,
      userId: user.id,
      role: invitation.role,
      status: 'active',
    });

    if (!user.defaultWorkspaceId) {
      await this.users.update(user.id, { defaultWorkspaceId: workspace.id });
    }

    await this.emitAudit({
      actorType: 'user',
      actorId: user.id,
      action: 'workspace.invitation_accepted',
      entityType: 'workspace_member',
      entityId: member.id,
      changes: { before: null, after: { workspace_id: workspace.id, role: member.role } },
      ...ctx,
    });

    return {
      workspace: presentWorkspace(workspace),
      member: presentWorkspaceMember(member, { email: user.email, fullName: user.fullName }),
      user_id: user.id,
    };
  }

  // ---- Provisioning helper (used by S6.3 migration & S6.4 signup) ----

  async createWorkspaceWithOwner(input: {
    name: string;
    slug: string;
    ownerUserId: string;
    locale?: 'vi' | 'en';
    timeZone?: string;
    planId?: string | null;
  }): Promise<{ workspace: WorkspaceEntity; ownerMember: WorkspaceMemberEntity }> {
    const workspace = await this.repo.createWorkspace({
      name: input.name,
      slug: input.slug,
      ownerUserId: input.ownerUserId,
      planId: input.planId ?? null,
      locale: input.locale ?? 'vi',
      timeZone: input.timeZone ?? 'Asia/Ho_Chi_Minh',
    });

    const ownerMember = await this.repo.createMember({
      workspaceId: workspace.id,
      userId: input.ownerUserId,
      role: 'owner',
      status: 'active',
    });

    await this.users.update(input.ownerUserId, { defaultWorkspaceId: workspace.id });

    return { workspace, ownerMember };
  }

  // ---- Internal helpers ----

  private requireActiveWorkspaceId(actor: AuthenticatedUser): string {
    const workspaceId = TenantContext.get()?.workspaceId ?? actor.workspaceId;
    if (!workspaceId) {
      throw new AppError('tenant_context_missing', 'No active workspace selected');
    }
    return workspaceId;
  }

  private async assertWorkspaceAdmin(workspaceId: string, actor: AuthenticatedUser): Promise<void> {
    if (actor.impersonatedBy) {
      return;
    }
    const member = await this.repo.findMemberByWorkspaceAndUser(workspaceId, actor.id);
    if (!member || member.status !== 'active' || !isWorkspaceAdminRole(member.role)) {
      throw new AppError('forbidden', 'Workspace owner or admin privileges required');
    }
  }

  private async emitAudit(event: AuditRecordEvent): Promise<void> {
    await this.eventEmitter.emitAsync(DOMAIN_EVENTS.AUDIT_RECORD, event);
  }
}
