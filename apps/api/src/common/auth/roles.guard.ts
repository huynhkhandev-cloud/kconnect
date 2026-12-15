import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { ApiTokenScope, Permission, UserRole } from '@kconnect/shared';
import type { Request } from 'express';
import { AppError } from '../errors/app-error.util';
import { API_TOKEN_SCOPES_KEY, IS_PUBLIC_KEY, PERMISSIONS_KEY, ROLES_KEY } from './auth.decorator';
import type { AuthenticatedUser } from './auth-user.types';

interface AuthenticatedRequest extends Request {
  user?: AuthenticatedUser;
}

@Injectable()
export class RolesGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    if (typeof context.getType === 'function' && context.getType() !== 'http') {
      return true;
    }

    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) {
      return true;
    }

    const requiredRoles = this.reflector.getAllAndOverride<UserRole[] | undefined>(ROLES_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    const requiredPermissions = this.reflector.getAllAndOverride<Permission[] | undefined>(
      PERMISSIONS_KEY,
      [context.getHandler(), context.getClass()],
    );

    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const user = request.user;

    if (user?.authType === 'api_token') {
      const scopes = this.reflector.get<ApiTokenScope[]>(
        API_TOKEN_SCOPES_KEY,
        context.getHandler(),
      );
      if (!scopes?.length || !scopes.every((scope) => user.apiTokenScopes?.includes(scope))) {
        throw new AppError('forbidden', 'API token lacks required scope for this endpoint');
      }
    }

    if (
      (!requiredRoles || requiredRoles.length === 0) &&
      (!requiredPermissions || requiredPermissions.length === 0)
    ) {
      return true;
    }

    if (!user) {
      throw new AppError('unauthenticated', 'Authentication required');
    }

    if (requiredRoles && requiredRoles.length > 0 && !requiredRoles.includes(user.role)) {
      throw new AppError('forbidden', 'Insufficient role permissions');
    }

    if (requiredPermissions && requiredPermissions.length > 0) {
      const hasAll = requiredPermissions.every((perm) => user.permissions.includes(perm));
      if (!hasAll) {
        throw new AppError('forbidden', 'Insufficient permissions');
      }
    }

    return true;
  }
}
