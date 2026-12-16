import type { UserRole, UserStatus } from '@kconnect/shared';
import type { UserTeamMembership } from './auth-user.types';

export const AUTH_USER_LOOKUP = Symbol('AUTH_USER_LOOKUP');

export interface AuthUserSnapshot {
  id: string;
  role: UserRole;
  status: UserStatus;
  sessionVersion?: string;
  teamMemberships: UserTeamMembership[];
}

export interface AuthUserLookupPort {
  findAuthSnapshotById(userId: string): Promise<AuthUserSnapshot | null>;
}
