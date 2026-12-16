import type {
  SupportedLocale,
  UserAvailability,
  WorkspaceBillingProfile,
  WorkspaceMemberStatus,
  WorkspaceRole,
  WorkspaceStatus,
} from '@kconnect/shared';

export interface WorkspaceSupportPolicy {
  notify_owner_on_support_access?: boolean | null;
  support_access_requires_approval?: boolean;
  allow_support_to_reply?: boolean;
  approved_actor_id?: string | null;
  approved_until?: Date | null;
  approved_by?: string | null;
}

export interface WorkspaceEntity {
  supportPolicy?: WorkspaceSupportPolicy;
  id: string;
  name: string;
  slug: string;
  status: WorkspaceStatus;
  ownerUserId: string;
  planId: string | null;
  subscriptionId: string | null;
  locale: SupportedLocale;
  timeZone: string;
  billingProfile: WorkspaceBillingProfile;
  storagePrefix: string;
  creditBalance: number;
  suspendedReason: string | null;
  suspendedAt: Date | null;
  deletedAt: Date | null;
  purgeAfter: Date | null;
  lastLoginAt: Date | null;
  archivedAt: Date | null;
  inactivityWarningAt: Date | null;
  inactivityReminderAt: Date | null;
  inactivityResetAt: Date | null;
  purgeStartedAt: Date | null;
  settingsVersion: number;
  createdAt: Date;
  updatedAt: Date;
  version: number;
}

export interface WorkspaceMemberEntity {
  id: string;
  workspaceId: string;
  userId: string;
  role: WorkspaceRole;
  status: WorkspaceMemberStatus;
  availability: UserAvailability;
  maxConcurrentTickets: number;
  openTicketCount: number;
  skills: string[];
  languages: string[];
  lastAssignedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
  version: number;
}

export interface WorkspaceInvitationEntity {
  id: string;
  workspaceId: string;
  email: string;
  role: WorkspaceRole;
  tokenHash: string;
  invitedBy: string;
  expiresAt: Date;
  acceptedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
  version: number;
}

export interface CreateWorkspaceRecordInput {
  name: string;
  slug: string;
  ownerUserId: string;
  status?: WorkspaceStatus;
  planId?: string | null;
  locale?: SupportedLocale;
  timeZone?: string;
}

export interface UpdateWorkspaceRecordInput {
  supportPolicy?: WorkspaceSupportPolicy;
  expectedOwnerId?: string;
  expectedSettingsVersion?: number;
  name?: string;
  status?: WorkspaceStatus;
  planId?: string | null;
  subscriptionId?: string | null;
  locale?: SupportedLocale;
  timeZone?: string;
  billingProfile?: WorkspaceBillingProfile;
  suspendedReason?: string | null;
  suspendedAt?: Date | null;
  deletedAt?: Date | null;
  purgeAfter?: Date | null;
  archivedAt?: Date | null;
  inactivityWarningAt?: Date | null;
  inactivityReminderAt?: Date | null;
  inactivityResetAt?: Date | null;
}

export interface CreateWorkspaceMemberInput {
  workspaceId: string;
  userId: string;
  role: WorkspaceRole;
  status?: WorkspaceMemberStatus;
  availability?: UserAvailability;
  maxConcurrentTickets?: number;
  skills?: string[];
  languages?: string[];
}

export interface UpdateWorkspaceMemberRecordInput {
  role?: WorkspaceRole;
  status?: WorkspaceMemberStatus;
  availability?: UserAvailability;
  maxConcurrentTickets?: number;
  skills?: string[];
  languages?: string[];
}

export interface CreateWorkspaceInvitationInput {
  workspaceId: string;
  email: string;
  role: WorkspaceRole;
  tokenHash: string;
  invitedBy: string;
  expiresAt: Date;
}

export function isWorkspaceAdminRole(role: WorkspaceRole | undefined): boolean {
  return role === 'owner' || role === 'admin';
}
