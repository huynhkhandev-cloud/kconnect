import { SetMetadata } from '@nestjs/common';

export type WorkspaceCapability =
  | 'inbox_read'
  | 'inbox_write'
  | 'ticket_create'
  | 'invite_members'
  | 'billing'
  | 'export'
  | 'platform';

export const WORKSPACE_CAPABILITY_KEY = 'workspace_capability';
export const OPTIONAL_WORKSPACE_KEY = 'optional_workspace';
export const OptionalWorkspace = () => SetMetadata(OPTIONAL_WORKSPACE_KEY, true);
export const SKIP_TENANT_GUARD_KEY = 'skip_tenant_guard';

/**
 * Declares which workspace capability an endpoint exercises so WorkspaceStatusGuard
 * enforces docs/17-saas-multitenancy.md §6 without scattered status conditionals.
 */
export const RequireWorkspaceCapability = (capability: WorkspaceCapability) =>
  SetMetadata(WORKSPACE_CAPABILITY_KEY, capability);

/**
 * Marks user-scoped or platform-scoped endpoints that do not require an active workspace
 * (e.g., GET /me/workspaces, POST /auth/switch-workspace, /admin/*).
 */
export const SkipTenantGuard = () => SetMetadata(SKIP_TENANT_GUARD_KEY, true);
