import { createParamDecorator, ExecutionContext, SetMetadata } from '@nestjs/common';
import type { ApiTokenScope, Permission, UserRole } from '@kconnect/shared';
import type { AuthenticatedUser } from './auth-user.types';

export const WIDGET_SESSION_KEY = 'kconnect:allow_widget_session';
export const AllowWidgetSession = (): MethodDecorator => SetMetadata(WIDGET_SESSION_KEY, true);

export const IS_PUBLIC_KEY = 'kconnect:is_public';
export const ROLES_KEY = 'kconnect:roles';
export const PERMISSIONS_KEY = 'kconnect:permissions';

export const Public = (): MethodDecorator & ClassDecorator => SetMetadata(IS_PUBLIC_KEY, true);

export const Roles = (...roles: UserRole[]): MethodDecorator & ClassDecorator =>
  SetMetadata(ROLES_KEY, roles);

export const RequirePermissions = (
  ...permissions: Permission[]
): MethodDecorator & ClassDecorator => SetMetadata(PERMISSIONS_KEY, permissions);

export const API_TOKEN_SCOPES_KEY = 'kconnect:api_token_scopes';

// Only explicitly opted-in handlers are available to external integrations.
export const AllowApiToken = (first: ApiTokenScope, ...others: ApiTokenScope[]): MethodDecorator =>
  SetMetadata(API_TOKEN_SCOPES_KEY, [first, ...others]);

export const CurrentUser = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): AuthenticatedUser => {
    const req = ctx.switchToHttp().getRequest<{ user?: AuthenticatedUser }>();
    if (!req.user) {
      throw new Error('CurrentUser decorator used without authenticated user on request');
    }
    return req.user;
  },
);
