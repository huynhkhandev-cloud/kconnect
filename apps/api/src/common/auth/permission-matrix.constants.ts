import type { Permission, TeamMemberRole, UserRole } from '@kconnect/shared';

/**
 * Authoritative RBAC permission matrix from docs/11-security.md §3.
 * Roles: admin ⊃ manager ⊃ agent. Team role 'lead' adds team-scoped privileges.
 */
export const ROLE_PERMISSIONS: Record<UserRole, readonly Permission[]> = {
  agent: [
    'tickets:read',
    'tickets:reply',
    'tickets:note',
    'tickets:claim',
    'contacts:read',
    'contacts:write',
  ],
  manager: [
    'tickets:read',
    'tickets:read_all',
    'tickets:reply',
    'tickets:note',
    'tickets:claim',
    'tickets:assign',
    'tickets:merge',
    'tickets:bulk',
    'contacts:read',
    'contacts:write',
    'reports:read',
    'reports:read_team',
    'settings:read',
  ],
  admin: [
    'tickets:read',
    'tickets:read_all',
    'tickets:reply',
    'tickets:note',
    'tickets:claim',
    'tickets:assign',
    'tickets:merge',
    'tickets:bulk',
    'contacts:read',
    'contacts:write',
    'contacts:export',
    'contacts:delete',
    'reports:read',
    'reports:read_team',
    'settings:read',
    'settings:write',
    'users:manage',
    'audit:read',
  ],
};

export const TEAM_LEAD_EXTRA_PERMISSIONS: readonly Permission[] = [
  'tickets:assign',
  'tickets:merge',
  'tickets:bulk',
  'reports:read_team',
];

export function getPermissionsForRole(role: UserRole, isTeamLead = false): Permission[] {
  const perms = new Set<Permission>(ROLE_PERMISSIONS[role]);
  if (isTeamLead) {
    for (const perm of TEAM_LEAD_EXTRA_PERMISSIONS) {
      perms.add(perm);
    }
  }
  return Array.from(perms);
}

export function hasPermission(
  role: UserRole,
  permission: Permission,
  teamRole?: TeamMemberRole | null,
): boolean {
  if (ROLE_PERMISSIONS[role].includes(permission)) {
    return true;
  }
  if (teamRole === 'lead' && TEAM_LEAD_EXTRA_PERMISSIONS.includes(permission)) {
    return true;
  }
  return false;
}
