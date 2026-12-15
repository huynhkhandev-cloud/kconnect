export { WorkspacesModule } from './workspaces.module';
export {
  WorkspacesService,
  presentWorkspace,
  presentWorkspaceInvitation,
  presentWorkspaceMember,
} from './application/workspaces.service';
export {
  SEAT_LIMIT_CHECKER,
  WORKSPACE_REPOSITORY,
  type SeatLimitCheckerPort,
  type WorkspaceRepository,
} from './domain/workspace.repository';
export {
  isWorkspaceAdminRole,
  type WorkspaceEntity,
  type WorkspaceInvitationEntity,
  type WorkspaceMemberEntity,
} from './domain/workspace.entity';
