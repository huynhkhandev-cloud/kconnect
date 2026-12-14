export type PasswordResetType = 'reset' | 'invite';

export interface PasswordResetEntity {
  id: string;
  userId: string;
  tokenHash: string;
  type: PasswordResetType;
  expiresAt: Date;
  usedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
  version: number;
}

export interface CreatePasswordResetInput {
  userId: string;
  tokenHash: string;
  type: PasswordResetType;
  expiresAt: Date;
}
