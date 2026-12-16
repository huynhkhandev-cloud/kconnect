import type { CreateRefreshTokenInput, RefreshTokenEntity } from './refresh-token.entity';

export const REFRESH_TOKEN_REPOSITORY = Symbol('REFRESH_TOKEN_REPOSITORY');

export interface RefreshTokenRepository {
  create(input: CreateRefreshTokenInput): Promise<RefreshTokenEntity>;
  findActiveFamily(userId: string, familyId: string, now: Date): Promise<RefreshTokenEntity | null>;
  findByTokenHash(tokenHash: string): Promise<RefreshTokenEntity | null>;
  markUsedAtomic(id: string, now: Date): Promise<boolean>;
  revokeFamily(familyId: string, now: Date): Promise<number>;
  revokeAllForUser(userId: string, now: Date): Promise<number>;
}
