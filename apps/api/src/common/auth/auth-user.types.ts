import type { ApiTokenScope, Permission, TeamMemberRole, UserRole } from '@kconnect/shared';

export interface UserTeamMembership {
  teamId: string;
  role: TeamMemberRole;
}

export interface AuthenticatedUser {
  id: string;
  role: UserRole;
  sid: string;
  permissions: Permission[];
  teamMemberships: UserTeamMembership[];
  authType?: 'jwt' | 'api_token';
  apiTokenScopes?: ApiTokenScope[];
}

export interface AccessTokenClaims {
  sub: string;
  role: UserRole;
  sid: string;
  iss: string;
  aud: string;
  iat: number;
  exp: number;
}
