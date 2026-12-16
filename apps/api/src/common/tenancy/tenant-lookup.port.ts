import type {
  UserAvailability,
  WorkspaceMemberStatus,
  WorkspaceRole,
  WorkspaceStatus,
} from '@kconnect/shared';

export const TENANT_LOOKUP_PORT = Symbol('TENANT_LOOKUP_PORT');

export interface ResolvedTenantMembership {
  workspaceId: string;
  workspaceSlug: string;
  workspaceStatus: WorkspaceStatus;
  memberId: string;
  role: WorkspaceRole;
  status: WorkspaceMemberStatus;
}

export interface TenantLookupPort {
  forEachJobWorkspace(reason: string, work: (workspaceId: string) => Promise<void>): Promise<void>;
  hasOnlineMember(workspaceId: string, userIds?: string[]): Promise<boolean>;
  setMemberAvailability(
    workspaceId: string,
    userId: string,
    next: UserAvailability,
    expected?: UserAvailability,
  ): Promise<UserAvailability | null>;
  findActiveMembership(
    workspaceId: string,
    userId: string,
  ): Promise<ResolvedTenantMembership | null>;
  recordWorkspaceLogin(workspaceId: string, now: Date): Promise<void>;
  findWorkspaceStatus(workspaceId: string): Promise<WorkspaceStatus | null>;
  findDefaultMembershipForUser(userId: string): Promise<ResolvedTenantMembership | null>;
}
