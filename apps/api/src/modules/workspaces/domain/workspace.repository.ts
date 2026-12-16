import type {
  CreateWorkspaceInvitationInput,
  CreateWorkspaceMemberInput,
  CreateWorkspaceRecordInput,
  UpdateWorkspaceMemberRecordInput,
  UpdateWorkspaceRecordInput,
  WorkspaceEntity,
  WorkspaceInvitationEntity,
  WorkspaceMemberEntity,
} from './workspace.entity';

export const WORKSPACE_REPOSITORY = Symbol('WORKSPACE_REPOSITORY');
export const SEAT_LIMIT_CHECKER = Symbol('SEAT_LIMIT_CHECKER');

export interface SeatLimitCheckerPort {
  assertSeatAvailable(workspaceId: string, delta?: number): Promise<void>;
}

export interface WorkspaceFilter {
  q?: string;
  ownerId?: string;
  status?: WorkspaceEntity['status'];
  ids?: string[];
  page: number;
  limit: number;
}

export interface WorkspaceRepository {
  listWorkspaces(filter: WorkspaceFilter): Promise<{ items: WorkspaceEntity[]; total: number }>;
  createWorkspace(input: CreateWorkspaceRecordInput): Promise<WorkspaceEntity>;
  findWorkspaceById(id: string): Promise<WorkspaceEntity | null>;
  findWorkspaceBySlug(slug: string): Promise<WorkspaceEntity | null>;
  countWorkspacesOwnedByUser(userId: string): Promise<number>;
  updateWorkspace(id: string, patch: UpdateWorkspaceRecordInput): Promise<WorkspaceEntity | null>;
  recordWorkspaceLogin(id: string, now: Date): Promise<void>;
  dueForPurge(now: Date): AsyncIterable<string>;
  beginPurge(id: string, now: Date): Promise<boolean>;
  finishPurge(id: string, now: Date): Promise<boolean>;
  inactiveWorkspaces(cutoff: Date, warningBefore: Date): AsyncIterable<WorkspaceEntity>;
  setStorageBytes(id: string, bytes: number, uploading: boolean): Promise<void>;
  syncSubscription(
    id: string,
    patch: { status: 'active' | 'trialing' | 'past_due'; planId?: string; subscriptionId?: string },
  ): Promise<void>;
  adjustCreditBalance(workspaceId: string, delta: number): Promise<WorkspaceEntity | null>;

  createMember(input: CreateWorkspaceMemberInput): Promise<WorkspaceMemberEntity>;
  findMemberById(workspaceId: string, memberId: string): Promise<WorkspaceMemberEntity | null>;
  findMemberByWorkspaceAndUser(
    workspaceId: string,
    userId: string,
  ): Promise<WorkspaceMemberEntity | null>;
  listMembersByWorkspace(workspaceId: string): Promise<WorkspaceMemberEntity[]>;
  listMembershipsByUser(userId: string): Promise<WorkspaceMemberEntity[]>;
  countActiveMembers(workspaceId: string): Promise<number>;
  updateMember(
    workspaceId: string,
    memberId: string,
    patch: UpdateWorkspaceMemberRecordInput,
  ): Promise<WorkspaceMemberEntity | null>;
  transferOwnership(
    workspaceId: string,
    currentOwnerUserId: string,
    targetUserId: string,
  ): Promise<{ workspace: WorkspaceEntity; newOwner: WorkspaceMemberEntity }>;

  createInvitation(input: CreateWorkspaceInvitationInput): Promise<WorkspaceInvitationEntity>;
  findInvitationByTokenHash(tokenHash: string): Promise<WorkspaceInvitationEntity | null>;
  listPendingInvitationsForEmails(
    emails: string[],
    now: Date,
  ): Promise<
    Array<Pick<WorkspaceInvitationEntity, 'email' | 'workspaceId' | 'role' | 'expiresAt'>>
  >;
  listPendingInvitations(workspaceId: string, now: Date): Promise<WorkspaceInvitationEntity[]>;
  deleteInvitation(workspaceId: string, invitationId: string): Promise<boolean>;
  markInvitationAccepted(invitationId: string, now: Date): Promise<boolean>;
}
