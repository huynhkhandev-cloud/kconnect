import type {
  PlatformRole,
  SupportedLocale,
  UserAvailability,
  UserRole,
  UserStatus,
} from '@kconnect/shared';

export interface UserTwoFactorState {
  isEnabled: boolean;
  secretEncrypted: string | null;
  recoveryCodeHashes: string[];
}

export interface UpdateUserTwoFactorInput {
  isEnabled?: boolean;
  secretEncrypted?: string | null;
  recoveryCodeHashes?: string[];
}

export interface UserEntity {
  sessionVersion?: string;
  id: string;
  email: string;
  passwordHash: string | null;
  fullName: string;
  avatarUrl: string | null;
  role: UserRole;
  status: UserStatus;
  availability: UserAvailability;
  availabilityChangedAt: Date;
  maxConcurrentTickets: number;
  openTicketCount: number;
  lastAssignedAt: Date | null;
  skills: string[];
  languages: string[];
  locale: SupportedLocale;
  timeZone: string;
  twoFactor: UserTwoFactorState;
  failedLoginCount: number;
  lockedUntil: Date | null;
  lastLoginAt: Date | null;
  lastSeenAt: Date | null;
  platformRole: PlatformRole | null;
  defaultWorkspaceId: string | null;
  emailVerifiedAt: Date | null;
  deletedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
  version: number;
}

export interface CreateUserRecordInput {
  email: string;
  fullName: string;
  role: UserRole;
  status?: UserStatus;
  passwordHash?: string | null;
  maxConcurrentTickets?: number;
  locale?: SupportedLocale;
  timeZone?: string;
  platformRole?: PlatformRole | null;
  defaultWorkspaceId?: string | null;
  emailVerifiedAt?: Date | null;
}

export interface UpdateUserRecordInput {
  sessionVersion?: string;
  fullName?: string;
  avatarUrl?: string | null;
  role?: UserRole;
  status?: UserStatus;
  availability?: UserAvailability;
  availabilityChangedAt?: Date;
  maxConcurrentTickets?: number;
  skills?: string[];
  languages?: string[];
  locale?: SupportedLocale;
  timeZone?: string;
  failedLoginCount?: number;
  lockedUntil?: Date | null;
  platformRole?: PlatformRole | null;
  defaultWorkspaceId?: string | null;
  emailVerifiedAt?: Date | null;
}

export interface ListUsersFilter {
  role?: UserRole;
  status?: UserStatus;
  availability?: UserAvailability;
  userIds?: string[];
  q?: string;
  page: number;
  limit: number;
}

export interface PaginatedUsersResult {
  items: UserEntity[];
  total: number;
  page: number;
  limit: number;
}

export interface LoginFailureResult {
  failedLoginCount: number;
  lockedUntil: Date | null;
  justLocked: boolean;
}

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

export function isUserLocked(user: Pick<UserEntity, 'lockedUntil'>, now: Date): boolean {
  return user.lockedUntil !== null && user.lockedUntil.getTime() > now.getTime();
}
