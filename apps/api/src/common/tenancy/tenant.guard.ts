import { ALLOW_SUPPORT, SUPPORT_ACCESS, type SupportAccessPort } from './support-access.port';
import { CanActivate, ExecutionContext, Inject, Injectable, Optional } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { UserRole, WorkspaceRole } from '@kconnect/shared';
import type { SupportRequest } from './support-access.port';
import { IS_PUBLIC_KEY } from '../auth/auth.decorator';
import type { AuthenticatedUser } from '../auth/auth-user.types';
import { getPermissionsForRole } from '../auth/permission-matrix.constants';
import { AppConfigService } from '../config/app-config.service';
import { AppError } from '../errors/app-error.util';
import { TENANT_LOOKUP_PORT, type TenantLookupPort } from './tenant-lookup.port';
import { TenantContext, type TenantContextData } from './tenant-context.util';
import { OPTIONAL_WORKSPACE_KEY, SKIP_TENANT_GUARD_KEY } from './workspace-capability.decorator';

interface TenantRequest extends SupportRequest {
  tenant?: TenantContextData;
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
    @Optional() @Inject(SUPPORT_ACCESS) private readonly support?: SupportAccessPort,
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
    const request = context.switchToHttp().getRequest<TenantRequest>();
    const user = request.user;
    const activeCtx = TenantContext.get();
    if (
      activeCtx?.supportSessionId ||
      activeCtx?.impersonatedBy ||
      user?.supportSessionId ||
      user?.impersonatedBy
    ) {
      if (
        !this.support ||
        !user?.supportSessionId ||
        !activeCtx ||
        activeCtx.supportSessionId !== user.supportSessionId ||
        activeCtx.actorUserId !== user.id ||
        activeCtx.workspaceId !== user.workspaceId ||
        activeCtx.supportMode !== user.supportMode ||
        activeCtx.impersonatedBy !== user.id
      ) {
        throw new AppError('forbidden', 'This action is unavailable in support mode');
      }
      const workspace = await this.support.validate(user, request);
      if (
        !workspace.approved ||
        isPublic ||
        skipTenant ||
        !this.reflector.get<boolean>(ALLOW_SUPPORT, context.getHandler())
      ) {
        await request.supportAudit?.('denied', 0);
        throw new AppError('forbidden', 'This action is unavailable in support mode');
      }
      user.allowSupportToReply = workspace.allowReplyAsSelf;
      const readOnly = user.supportMode === 'read_only';
      if (readOnly && !['GET', 'HEAD'].includes(request.method)) {
        await request.supportAudit?.('denied', 0);
        throw new AppError('forbidden', 'Read-only support session');
      }
      user.role = 'admin';
      user.teamMemberships = [];
      user.permissions = getPermissionsForRole('admin').filter(
        (permission) => !readOnly || permission.includes(':read'),
      );
      request.workspaceStatus = workspace.status;
      activeCtx.workspaceStatus = workspace.status;
      activeCtx.workspaceSlug = workspace.slug;
      return true;
    }
    if (isPublic || skipTenant || !user) return true;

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
    if (user.authType === 'api_token') {
      if (baseRole !== 'admin') {
        throw new AppError('forbidden', 'API token issuer is no longer a workspace admin');
      }
      request.tenant = {
        workspaceId: membership.workspaceId,
        workspaceStatus: membership.workspaceStatus,
        workspaceSlug: membership.workspaceSlug,
        workspaceRole: membership.role,
        actorUserId: user.id,
        source: 'http',
      };
    } else {
      user.role = baseRole;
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
