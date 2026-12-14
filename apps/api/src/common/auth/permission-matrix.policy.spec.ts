import type { ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { PERMISSIONS, type Permission, type UserRole } from '@kconnect/shared';
import { AppError } from '../errors/app-error.util';
import type { AuthenticatedUser } from './auth-user.types';
import { IS_PUBLIC_KEY, PERMISSIONS_KEY, ROLES_KEY } from './auth.decorator';
import { getPermissionsForRole, hasPermission } from './permission-matrix.constants';
import {
  assertResourceAccess,
  canAssignTicketToOthers,
  canManageTeamMembers,
  canMergeOrBulkTickets,
  canPerformAction,
  canReadReports,
  canReadTeam,
  canViewTicket,
} from './resource-policy.util';
import { RolesGuard } from './roles.guard';

type RoleProfile = 'agent' | 'team_lead' | 'manager' | 'admin';

const EXPECTED_MATRIX: Record<Permission, Record<RoleProfile, boolean>> = {
  'tickets:read': { agent: true, team_lead: true, manager: true, admin: true },
  'tickets:read_all': { agent: false, team_lead: false, manager: true, admin: true },
  'tickets:reply': { agent: true, team_lead: true, manager: true, admin: true },
  'tickets:note': { agent: true, team_lead: true, manager: true, admin: true },
  'tickets:claim': { agent: true, team_lead: true, manager: true, admin: true },
  'tickets:assign': { agent: false, team_lead: true, manager: true, admin: true },
  'tickets:merge': { agent: false, team_lead: true, manager: true, admin: true },
  'tickets:bulk': { agent: false, team_lead: true, manager: true, admin: true },
  'contacts:read': { agent: true, team_lead: true, manager: true, admin: true },
  'contacts:write': { agent: true, team_lead: true, manager: true, admin: true },
  'contacts:export': { agent: false, team_lead: false, manager: false, admin: true },
  'contacts:delete': { agent: false, team_lead: false, manager: false, admin: true },
  'reports:read': { agent: false, team_lead: false, manager: true, admin: true },
  'reports:read_team': { agent: false, team_lead: true, manager: true, admin: true },
  'settings:read': { agent: false, team_lead: false, manager: true, admin: true },
  'settings:write': { agent: false, team_lead: false, manager: false, admin: true },
  'users:manage': { agent: false, team_lead: false, manager: false, admin: true },
  'audit:read': { agent: false, team_lead: false, manager: false, admin: true },
};

function makeUser(
  role: UserRole,
  memberships: Array<{ teamId: string; role: 'member' | 'lead' }> = [],
): AuthenticatedUser {
  const isLead = memberships.some((m) => m.role === 'lead');
  return {
    id: `user-${role}`,
    role,
    sid: 'sid-test',
    permissions: getPermissionsForRole(role, isLead),
    teamMemberships: memberships,
  };
}

function makeMockContext(user?: AuthenticatedUser): ExecutionContext {
  return {
    getHandler: () => ({}),
    getClass: () => ({}),
    switchToHttp: () => ({
      getRequest: () => ({ user }),
    }),
  } as unknown as ExecutionContext;
}

describe('FR-USR-003 / T0.7.3 & T0.7.5 Permission matrix, policies and RolesGuard', () => {
  it('covers every shared permission defined in @kconnect/shared', () => {
    expect(Object.keys(EXPECTED_MATRIX).sort()).toEqual([...PERMISSIONS].sort());
  });

  const rows: Array<[Permission, RoleProfile, boolean]> = [];
  for (const permission of PERMISSIONS) {
    const row = EXPECTED_MATRIX[permission];
    rows.push([permission, 'agent', row.agent]);
    rows.push([permission, 'team_lead', row.team_lead]);
    rows.push([permission, 'manager', row.manager]);
    rows.push([permission, 'admin', row.admin]);
  }

  test.each(rows)('permission %s for %s => %s', (permission, profile, expected) => {
    const role: UserRole = profile === 'team_lead' ? 'agent' : profile;
    const teamRole = profile === 'team_lead' ? 'lead' : 'member';
    expect(hasPermission(role, permission, teamRole)).toBe(expected);

    const perms = getPermissionsForRole(role, profile === 'team_lead');
    expect(perms.includes(permission)).toBe(expected);
  });

  describe('resource scoping and IDOR 404 defense', () => {
    const teamA = '6571a0ee0000000000000001';
    const teamB = '6571a0ee0000000000000002';

    const agent = makeUser('agent', [{ teamId: teamA, role: 'member' }]);
    const leadA = makeUser('agent', [{ teamId: teamA, role: 'lead' }]);
    const manager = makeUser('manager');
    const admin = makeUser('admin');

    it('scopes ticket viewing to own assignment or own team for agents and all for managers/admins', () => {
      expect(canViewTicket(agent, { teamId: teamA, assigneeId: null })).toBe(true);
      expect(canViewTicket(agent, { teamId: teamB, assigneeId: agent.id })).toBe(true);
      expect(canViewTicket(agent, { teamId: teamB, assigneeId: null })).toBe(false);
      expect(canViewTicket(manager, { teamId: teamB, assigneeId: null })).toBe(true);
      expect(canViewTicket(admin, { teamId: teamB, assigneeId: null })).toBe(true);
    });

    it('restricts assign-others, merge/bulk, and team management to team leads (own team) or managers/admins', () => {
      expect(canAssignTicketToOthers(agent, { teamId: teamA, assigneeId: null })).toBe(false);
      expect(canAssignTicketToOthers(leadA, { teamId: teamA, assigneeId: null })).toBe(true);
      expect(canAssignTicketToOthers(leadA, { teamId: teamB, assigneeId: null })).toBe(false);
      expect(canAssignTicketToOthers(manager, { teamId: teamB, assigneeId: null })).toBe(true);

      expect(canMergeOrBulkTickets(agent, teamA)).toBe(false);
      expect(canMergeOrBulkTickets(leadA, teamA)).toBe(true);
      expect(canMergeOrBulkTickets(leadA, teamB)).toBe(false);
      expect(canMergeOrBulkTickets(admin, teamB)).toBe(true);

      expect(canReadTeam(agent, teamA)).toBe(true);
      expect(canReadTeam(agent, teamB)).toBe(false);
      expect(canReadTeam(manager, teamB)).toBe(true);

      expect(canManageTeamMembers(agent, teamA)).toBe(false);
      expect(canManageTeamMembers(leadA, teamA)).toBe(true);
      expect(canManageTeamMembers(leadA, teamB)).toBe(false);
      expect(canManageTeamMembers(manager, teamA)).toBe(false);
      expect(canManageTeamMembers(admin, teamB)).toBe(true);

      expect(canReadReports(agent, teamA)).toBe(false);
      expect(canReadReports(leadA, teamA)).toBe(true);
      expect(canReadReports(leadA, teamB)).toBe(false);
      expect(canReadReports(manager, teamB)).toBe(true);

      expect(canPerformAction(leadA, 'tickets:assign', teamA)).toBe(true);
      expect(canPerformAction(leadA, 'tickets:assign', teamB)).toBe(false);
      expect(canPerformAction(admin, 'users:manage')).toBe(true);
      expect(canPerformAction(agent, 'users:manage')).toBe(false);
    });

    it('throws 404 not_found (IDOR defense) when assertResourceAccess fails', () => {
      expect(() => assertResourceAccess(true)).not.toThrow();
      expect(() => assertResourceAccess(false, 'ticket_not_found', 'Ticket not found')).toThrow(
        AppError,
      );
      try {
        assertResourceAccess(false, 'team_not_found', 'Team not found');
      } catch (err) {
        expect(err).toBeInstanceOf(AppError);
        expect((err as AppError).statusCode).toBe(404);
        expect((err as AppError).code).toBe('team_not_found');
      }
    });
  });

  describe('RolesGuard enforcement', () => {
    function buildGuard(metadata: Record<string, unknown>): RolesGuard {
      const reflector = {
        getAllAndOverride: (key: string) => metadata[key],
      } as unknown as Reflector;
      return new RolesGuard(reflector);
    }

    it('allows public routes and routes without role/permission metadata', () => {
      expect(buildGuard({ [IS_PUBLIC_KEY]: true }).canActivate(makeMockContext())).toBe(true);
      expect(buildGuard({}).canActivate(makeMockContext(makeUser('agent')))).toBe(true);
    });

    function expectAppError(fn: () => unknown, code: string, statusCode: number): void {
      try {
        fn();
        throw new Error(`Expected AppError(${code}) to be thrown`);
      } catch (err) {
        expect(err).toBeInstanceOf(AppError);
        expect((err as AppError).code).toBe(code);
        expect((err as AppError).statusCode).toBe(statusCode);
      }
    }

    it('throws unauthenticated when user is missing on protected role route', () => {
      const guard = buildGuard({ [ROLES_KEY]: ['admin'] });
      expectAppError(() => guard.canActivate(makeMockContext()), 'unauthenticated', 401);
    });

    it('enforces @Roles and @RequirePermissions with 403 forbidden', () => {
      const roleGuard = buildGuard({ [ROLES_KEY]: ['manager', 'admin'] });
      expect(roleGuard.canActivate(makeMockContext(makeUser('manager')))).toBe(true);
      expect(roleGuard.canActivate(makeMockContext(makeUser('admin')))).toBe(true);
      expectAppError(
        () => roleGuard.canActivate(makeMockContext(makeUser('agent'))),
        'forbidden',
        403,
      );

      const permGuard = buildGuard({ [PERMISSIONS_KEY]: ['contacts:export'] });
      expect(permGuard.canActivate(makeMockContext(makeUser('admin')))).toBe(true);
      expectAppError(
        () => permGuard.canActivate(makeMockContext(makeUser('manager'))),
        'forbidden',
        403,
      );
    });
  });
});
