import type {
  CreatePasswordResetInput,
  PasswordResetEntity,
  PasswordResetType,
} from './password-reset.entity';

export const PASSWORD_RESET_REPOSITORY = Symbol('PASSWORD_RESET_REPOSITORY');

export interface PasswordResetRepository {
  create(input: CreatePasswordResetInput): Promise<PasswordResetEntity>;
  findByTokenHash(tokenHash: string): Promise<PasswordResetEntity | null>;
  markUsedAtomic(id: string, now: Date): Promise<boolean>;
  invalidateUnusedForUser(userId: string, type: PasswordResetType, now: Date): Promise<number>;
}
