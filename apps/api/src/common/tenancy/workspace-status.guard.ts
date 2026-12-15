import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { WorkspaceStatus } from '@kconnect/shared';
import type { Request } from 'express';
import { IS_PUBLIC_KEY } from '../auth/auth.decorator';
import { AppError } from '../errors/app-error.util';
import { TenantContext } from './tenant-context.util';
import {
  SKIP_TENANT_GUARD_KEY,
  WORKSPACE_CAPABILITY_KEY,
  type WorkspaceCapability,
} from './workspace-capability.decorator';

interface StatusAwareRequest extends Request {
  workspaceStatus?: WorkspaceStatus;
}

const SAFE_READ_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * Enforces docs/17-saas-multitenancy.md §6 capability matrix by workspace status
 * (S6.2 / T6.2.6).
 *
 * - active / trialing: all capabilities allowed (plan limits enforced by EntitlementService)
 * - past_due: inbox, tickets, billing, export allowed; invite_members blocked
 * - suspended: read-only inbox, billing, and export allowed; all mutations & invites blocked
 * - deleted: rejected with 404
 */
@Injectable()
export class WorkspaceStatusGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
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

    const request = context.switchToHttp().getRequest<StatusAwareRequest>();
    const status = request.workspaceStatus ?? TenantContext.get()?.workspaceStatus;
    if (!status || status === 'active' || status === 'trialing') {
      return true;
    }

    if (status === 'deleted') {
      throw new AppError('workspace_not_found', 'Workspace has been deleted');
    }

    const capability = this.reflector.getAllAndOverride<WorkspaceCapability | undefined>(
      WORKSPACE_CAPABILITY_KEY,
      [context.getHandler(), context.getClass()],
    );

    // Billing and data export are always accessible in past_due and suspended states
    if (capability === 'billing' || capability === 'export' || capability === 'platform') {
      return true;
    }

    if (status === 'past_due') {
      if (capability === 'invite_members') {
        throw new AppError(
          'subscription_required',
          'Workspace subscription is past due; settle the open invoice before inviting members',
        );
      }
      return true;
    }

    // status === 'suspended': read-only inbox allowed; all writes blocked
    const method = (request.method ?? 'GET').toUpperCase();
    if (
      capability === 'inbox_read' ||
      (capability === undefined && SAFE_READ_METHODS.has(method))
    ) {
      return true;
    }

    throw new AppError(
      'workspace_suspended',
      'This workspace is currently suspended; only read-only views, billing, and export are available',
    );
  }
}
