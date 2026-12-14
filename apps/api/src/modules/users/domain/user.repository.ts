import type { UserAvailability } from '@kconnect/shared';
import type {
  CreateUserRecordInput,
  ListUsersFilter,
  LoginFailureResult,
  PaginatedUsersResult,
  UpdateUserRecordInput,
  UserEntity,
} from './user.entity';

export const USER_REPOSITORY = Symbol('USER_REPOSITORY');

export interface UserRepository {
  create(input: CreateUserRecordInput): Promise<UserEntity>;
  findById(id: string): Promise<UserEntity | null>;
  findByEmail(email: string): Promise<UserEntity | null>;
  findByIds(ids: string[]): Promise<UserEntity[]>;
  list(filter: ListUsersFilter): Promise<PaginatedUsersResult>;
  update(id: string, patch: UpdateUserRecordInput): Promise<UserEntity | null>;
  recordLoginFailure(
    id: string,
    maxFailures: number,
    lockDurationMs: number,
    now: Date,
  ): Promise<LoginFailureResult | null>;
  recordLoginSuccess(id: string, now: Date, upgradedPasswordHash?: string): Promise<void>;
  setPasswordAndActivate(
    id: string,
    passwordHash: string,
    fullName?: string,
  ): Promise<UserEntity | null>;
  updateAvailability(
    id: string,
    availability: UserAvailability,
    now: Date,
  ): Promise<UserEntity | null>;
  adjustOpenTicketCount(id: string, delta: number, assignedAt?: Date): Promise<void>;
}
