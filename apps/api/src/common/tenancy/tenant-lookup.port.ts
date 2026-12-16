import type { WorkspaceMemberStatus, WorkspaceRole, WorkspaceStatus } from '@kconnect/shared';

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
  findActiveMembership(
    workspaceId: string,
    userId: string,
  ): Promise<ResolvedTenantMembership | null>;
  recordWorkspaceLogin(workspaceId: string, now: Date): Promise<void>;
  findWorkspaceStatus(workspaceId: string): Promise<WorkspaceStatus | null>;
  findDefaultMembershipForUser(userId: string): Promise<ResolvedTenantMembership | null>;
}
