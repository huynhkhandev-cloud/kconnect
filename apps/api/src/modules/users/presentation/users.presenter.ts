import type { AuthUserSummary, UserResponse } from '@kconnect/shared';
import type { UserEntity } from '../domain/user.entity';

export function presentUser(user: UserEntity): UserResponse {
  return {
    id: user.id,
    email: user.email,
    full_name: user.fullName,
    avatar_url: user.avatarUrl,
    role: user.role,
    status: user.status,
    availability: user.availability,
    availability_changed_at: user.availabilityChangedAt.toISOString(),
    max_concurrent_tickets: user.maxConcurrentTickets,
    open_ticket_count: user.openTicketCount,
    skills: user.skills,
    languages: user.languages,
    locale: user.locale,
    time_zone: user.timeZone,
    two_factor_enabled: user.twoFactor.isEnabled,
    last_login_at: user.lastLoginAt ? user.lastLoginAt.toISOString() : null,
    last_seen_at: user.lastSeenAt ? user.lastSeenAt.toISOString() : null,
    created_at: user.createdAt.toISOString(),
    updated_at: user.updatedAt.toISOString(),
  };
}

export function presentAuthUserSummary(
  user: UserEntity,
  workspaceContext?: {
    workspaceId?: string | null;
    workspaceRole?: 'owner' | 'admin' | 'manager' | 'agent';
  },
): AuthUserSummary {
  const summary: AuthUserSummary = {
    id: user.id,
    email: user.email,
    full_name: user.fullName,
    avatar_url: user.avatarUrl,
    role: user.role,
    status: user.status,
    availability: user.availability,
    locale: user.locale,
    time_zone: user.timeZone,
    two_factor_enabled: user.twoFactor.isEnabled,
  };
  if (user.platformRole) {
    summary.platform_role = user.platformRole;
  }
  if (workspaceContext?.workspaceId) {
    summary.active_workspace_id = workspaceContext.workspaceId;
  }
  if (workspaceContext?.workspaceRole) {
    summary.workspace_role = workspaceContext.workspaceRole;
    summary.role =
      workspaceContext.workspaceRole === 'owner' ? 'admin' : workspaceContext.workspaceRole;
  }
  if (user.emailVerifiedAt !== null) {
    summary.email_verified = true;
  }
  return summary;
}
