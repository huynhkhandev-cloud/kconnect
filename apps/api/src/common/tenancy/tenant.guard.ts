import { CanActivate, ExecutionContext, Inject, Injectable, Optional } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { UserRole, WorkspaceRole } from '@kconnect/shared';
import type { Request } from 'express';
import { IS_PUBLIC_KEY } from '../auth/auth.decorator';
import type { AuthenticatedUser } from '../auth/auth-user.types';
import { getPermissionsForRole } from '../auth/permission-matrix.constants';
import { AppConfigService } from '../config/app-config.service';
import { AppError } from '../errors/app-error.util';
import { TENANT_LOOKUP_PORT, type TenantLookupPort } from './tenant-lookup.port';
import { TenantContext } from './tenant-context.util';
import { OPTIONAL_WORKSPACE_KEY, SKIP_TENANT_GUARD_KEY } from './workspace-capability.decorator';

interface TenantRequest extends Request {
  user?: AuthenticatedUser;
  workspaceStatus?: string;
}

function mapWorkspaceRoleToBaseRole(role: WorkspaceRole): UserRole {
  if (role === 'owner' || role === 'admin') {
    return 'admin';
  }
  return role;
}

/**
 * Verifies workspace membership and enforces RBAC per workspace (S6.2 / T6.2.6, docs/17 §4).
 *
 * - Runs after AuthGuard.
 * - Rejects disabled / disabled_by_plan members and deleted workspaces.
 * - Preserves single-tenant backward compatibility when FEATURE_MULTI_TENANT=false and JWT lacks `wid`.
 */
@Injectable()
export class TenantGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly config: AppConfigService,
    @Optional()
    @Inject(TENANT_LOOKUP_PORT)
    private readonly tenantLookup?: TenantLookupPort,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    if (typeof context.getType === 'function' && context.getType() !== 'http') {
      return true;
    }

    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    const skipTenant = this.reflector.getAllAndOverride<boolean>(SKIP_TENANT_GUARD_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic || skipTenant) {
      return true;
    }

    const request = context.switchToHttp().getRequest<TenantRequest>();
    const user = request.user;
    if (!user) {
      return true;
    }

    const activeCtx = TenantContext.get();
    const workspaceId = activeCtx?.workspaceId ?? user.workspaceId;
    const isMultiTenant = this.config.get('FEATURE_MULTI_TENANT');

    // Legacy single-tenant mode: allow requests without `wid` claim
    if (!workspaceId) {
      if (isMultiTenant && !this.reflector.get(OPTIONAL_WORKSPACE_KEY, context.getHandler())) {
        throw new AppError(
          'tenant_context_missing',
          'Active workspace selection is required for this endpoint',
        );
      }
      return true;
    }

    // Platform support-mode tokens carry impersonatedBy; validate workspace existence/status only
    if (activeCtx?.impersonatedBy && this.tenantLookup) {
      const wsStatus = await this.tenantLookup.findWorkspaceStatus(workspaceId);
      if (!wsStatus || wsStatus === 'deleted') {
        throw new AppError('workspace_not_found', 'Workspace not found');
      }
      request.workspaceStatus = wsStatus;
      user.workspaceId = workspaceId;
      user.impersonatedBy = activeCtx.impersonatedBy;
      user.supportSessionId = activeCtx.supportSessionId;
      user.supportMode = activeCtx.supportMode;
      return true;
    }

    if (!this.tenantLookup) {
      return true;
    }

    const membership = await this.tenantLookup.findActiveMembership(workspaceId, user.id);
    if (!membership) {
      throw new AppError('forbidden', 'You do not have active access to this workspace');
    }
    if (membership.workspaceStatus === 'deleted') {
      throw new AppError('workspace_not_found', 'Workspace has been deleted');
    }
    if (membership.status === 'disabled' || membership.status === 'disabled_by_plan') {
      throw new AppError(
        'account_disabled',
        membership.status === 'disabled_by_plan'
          ? 'Your seat is paused due to workspace plan limits'
          : 'Your workspace membership has been disabled',
      );
    }

    const baseRole = mapWorkspaceRoleToBaseRole(membership.role);
    const isTeamLead = user.teamMemberships.some((m) => m.role === 'lead');

    user.workspaceId = membership.workspaceId;
    user.workspaceRole = membership.role;
    user.role = baseRole;
    if (user.authType !== 'api_token') {
      user.permissions = getPermissionsForRole(baseRole, isTeamLead);
    }
    request.workspaceStatus = membership.workspaceStatus;
    if (activeCtx) {
      activeCtx.workspaceSlug = membership.workspaceSlug;
      activeCtx.workspaceStatus = membership.workspaceStatus;
      activeCtx.workspaceRole = membership.role;
    }

    return true;
  }
}
