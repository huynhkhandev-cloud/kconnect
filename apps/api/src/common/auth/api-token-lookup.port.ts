import type { ApiTokenScope } from '@kconnect/shared';

export const API_TOKEN_LOOKUP = Symbol('API_TOKEN_LOOKUP');

export function isApiToken(value: string): boolean {
  return /^(?:kc_live_|kct_)[a-f0-9]{48}$/.test(value);
}

export interface AuthenticatedApiToken {
  workspaceId?: string;
  id: string;
  name: string;
  scopes: ApiTokenScope[];
  createdByUserId: string;
}

export interface ApiTokenLookupPort {
  authenticateRawToken(rawToken: string): Promise<AuthenticatedApiToken | null>;
}
