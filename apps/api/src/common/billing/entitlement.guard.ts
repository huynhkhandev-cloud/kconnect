import { CanActivate, ExecutionContext, Inject, Injectable, Optional } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { AuthenticatedUser } from '../auth/auth-user.types';
import { IS_PUBLIC_KEY } from '../auth/auth.decorator';
import { TenantContext } from '../tenancy/tenant-context.util';
import {
  ENFORCE_LIMIT_KEY,
  REQUIRES_FEATURE_KEY,
  type EnforceLimitMetadata,
} from './billing.decorator';
import { ENTITLEMENT_SERVICE, type EntitlementServicePort } from './entitlement.port';

/**
 * Global guard evaluating `@RequiresFeature(...)` and `@EnforceLimit(...)` decorators
 * against the workspace's resolved entitlements. Maps failures to HTTP 402.
 */
@Injectable()
export class EntitlementGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    @Optional()
    @Inject(ENTITLEMENT_SERVICE)
    private readonly entitlements?: EntitlementServicePort,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    if (context.getType() !== 'http' || !this.entitlements) {
      return true;
    }

    const targets = [context.getHandler(), context.getClass()];
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, targets);
    if (isPublic) {
      return true;
    }

    const requiredFeature = this.reflector.getAllAndOverride<string | undefined>(
      REQUIRES_FEATURE_KEY,
      targets,
    );
    const enforceLimit = this.reflector.getAllAndOverride<EnforceLimitMetadata | undefined>(
      ENFORCE_LIMIT_KEY,
      targets,
    );

    const { user } = context.switchToHttp().getRequest<{ user?: AuthenticatedUser }>();
    const apiToken = user?.authType === 'api_token';
    if (!requiredFeature && !enforceLimit && !apiToken) {
      return true;
    }

    const workspaceId = TenantContext.get()?.workspaceId ?? user?.workspaceId;
    if (!workspaceId) {
      return true;
    }

    if (apiToken) {
      await this.entitlements.assertFeature('api_access', workspaceId);
    }
    if (requiredFeature) {
      await this.entitlements.assertFeature(requiredFeature, workspaceId);
    }

    if (enforceLimit) {
      await this.entitlements.assertWithinLimit(enforceLimit.featureKey, {
        delta: enforceLimit.delta,
        workspaceId,
      });
    }

    return true;
  }
}
