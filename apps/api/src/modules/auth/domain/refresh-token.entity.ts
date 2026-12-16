import type { PlatformRole } from '@kconnect/shared';

export interface RefreshTokenEntity {
  id: string;
  userId: string;
  workspaceId: string | null;
  familyId: string;
  platformRole?: PlatformRole | null;
  sessionVersion?: string;
  tokenHash: string;
  expiresAt: Date;
  usedAt: Date | null;
  revokedAt: Date | null;
  userAgent: string | null;
  ip: string | null;
  createdAt: Date;
  updatedAt: Date;
  version: number;
}

export interface CreateRefreshTokenInput {
  userId: string;
  workspaceId?: string | null;
  familyId: string;
  platformRole?: PlatformRole | null;
  sessionVersion?: string;
  tokenHash: string;
  expiresAt: Date;
  userAgent?: string | null;
  ip?: string | null;
}
