import type { ErrorCode, Permission } from '@kconnect/shared';
import { AppError } from '../errors/app-error.util';
import type { AuthenticatedUser } from './auth-user.types';
import { hasPermission } from './permission-matrix.constants';

export interface ScopedTicketResource {
  teamId: string | null;
  assigneeId: string | null;
}

export function isMemberOfTeam(user: AuthenticatedUser, teamId: string): boolean {
  return user.teamMemberships.some((m) => m.teamId === teamId);
}

export function isLeadOfTeam(user: AuthenticatedUser, teamId: string): boolean {
  return user.teamMemberships.some((m) => m.teamId === teamId && m.role === 'lead');
}

export function getUserTeamRole(
  user: AuthenticatedUser,
  teamId: string | null,
): 'member' | 'lead' | null {
  if (!teamId) {
    return null;
  }
  const found = user.teamMemberships.find((m) => m.teamId === teamId);
  return found ? found.role : null;
}

export function canPerformAction(
  user: AuthenticatedUser,
  permission: Permission,
  teamId?: string | null,
): boolean {
  const teamRole = teamId ? getUserTeamRole(user, teamId) : null;
  if (teamId !== undefined) {
    return hasPermission(user.role, permission, teamRole);
  }
  return user.permissions.includes(permission);
}

export function canViewTicket(user: AuthenticatedUser, ticket: ScopedTicketResource): boolean {
  if (user.role === 'admin' || user.role === 'manager') {
    return true;
  }
  if (ticket.assigneeId !== null && ticket.assigneeId === user.id) {
    return true;
  }
  if (ticket.teamId !== null && isMemberOfTeam(user, ticket.teamId)) {
    return true;
  }
  return false;
}

export function canAssignTicketToOthers(
  user: AuthenticatedUser,
  ticket: ScopedTicketResource,
): boolean {
  if (user.role === 'admin' || user.role === 'manager') {
    return true;
  }
  return ticket.teamId !== null && isLeadOfTeam(user, ticket.teamId);
}

export function canMergeOrBulkTickets(user: AuthenticatedUser, teamId: string | null): boolean {
  if (user.role === 'admin' || user.role === 'manager') {
    return true;
  }
  return teamId !== null && isLeadOfTeam(user, teamId);
}

export function canReadTeam(user: AuthenticatedUser, teamId: string): boolean {
  if (user.role === 'admin' || user.role === 'manager') {
    return true;
  }
  return isMemberOfTeam(user, teamId);
}

export function canManageTeamMembers(user: AuthenticatedUser, teamId: string): boolean {
  if (user.role === 'admin') {
    return true;
  }
  return isLeadOfTeam(user, teamId);
}

export function canReadReports(user: AuthenticatedUser, teamId?: string | null): boolean {
  if (user.role === 'admin' || user.role === 'manager') {
    return true;
  }
  return Boolean(teamId && isLeadOfTeam(user, teamId));
}

/**
 * IDOR defense per docs/11-security.md §3:
 * Unauthorized access to an existing resource ID returns 404 (not 403) so existence is not leaked.
 */
export function assertResourceAccess(
  allowed: boolean,
  notFoundCode: ErrorCode = 'not_found',
  message = 'Resource not found',
): void {
  if (!allowed) {
    throw new AppError(notFoundCode, message);
  }
}
