import type {
  ApiTokenScope,
  Permission,
  PlatformRole,
  TeamMemberRole,
  UserRole,
  WorkspaceRole,
} from '@kconnect/shared';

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
  workspaceId?: string;
  workspaceRole?: WorkspaceRole;
  platformRole?: PlatformRole;
  impersonatedBy?: string;
  supportSessionId?: string;
  supportVersion?: number;
  allowSupportToReply?: boolean;
  supportMode?: 'read_only' | 'elevated';
}

export interface AccessTokenClaims {
  sub: string;
  role: UserRole;
  sid: string;
  wid?: string;
  wrole?: WorkspaceRole | 'viewer';
  pr?: PlatformRole;
  sv?: string;
  impersonated_by?: string;
  sm?: string;
  smv?: number;
  sm_mode?: 'read_only' | 'elevated';
  iss: string;
  aud: string;
  iat: number;
  exp: number;
}
