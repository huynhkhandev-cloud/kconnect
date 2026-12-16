import type { UserEntity } from '../domain/user.entity';
import type { HydratedUserDocument } from './schemas/user.schema';

export function mapUserDocumentToEntity(doc: HydratedUserDocument): UserEntity {
  return {
    id: doc._id.toHexString(),
    email: doc.email,
    passwordHash: doc.password_hash ?? null,
    fullName: doc.full_name,
    avatarUrl: doc.avatar_url ?? null,
    role: doc.role,
    status: doc.status,
    availability: doc.availability,
    availabilityChangedAt: doc.availability_changed_at,
    maxConcurrentTickets: doc.max_concurrent_tickets,
    openTicketCount: doc.open_ticket_count,
    lastAssignedAt: doc.last_assigned_at ?? null,
    skills: doc.skills ?? [],
    languages: doc.languages ?? [],
    locale: doc.locale,
    timeZone: doc.time_zone,
    twoFactor: {
      isEnabled: Boolean(doc.two_factor?.is_enabled),
      secretEncrypted: doc.two_factor?.secret_encrypted ?? null,
      recoveryCodeHashes: Array.isArray(doc.two_factor?.recovery_code_hashes)
        ? [...doc.two_factor.recovery_code_hashes]
        : [],
    },
    failedLoginCount: doc.failed_login_count,
    lockedUntil: doc.locked_until ?? null,
    lastLoginAt: doc.last_login_at ?? null,
    lastSeenAt: doc.last_seen_at ?? null,
    sessionVersion: doc.session_version,
    platformRole: doc.platform_role ?? null,
    defaultWorkspaceId: doc.default_workspace_id ? doc.default_workspace_id.toHexString() : null,
    emailVerifiedAt: doc.email_verified_at ?? null,
    deletedAt: doc.deleted_at ?? null,
    createdAt: doc.created_at,
    updatedAt: doc.updated_at,
    version: doc.version,
  };
}
