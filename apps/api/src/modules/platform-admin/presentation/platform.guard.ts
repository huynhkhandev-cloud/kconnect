import {
  Inject,
  Injectable,
  SetMetadata,
  type CanActivate,
  type ExecutionContext,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { PlatformRole } from '@kconnect/shared';
import type { Request } from 'express';
import type { AuthenticatedUser } from '../../../common/auth/auth-user.types';
import { AppConfigService } from '../../../common/config/app-config.service';
import { AppError } from '../../../common/errors/app-error.util';
import { resolveRequestId, type RequestWithId } from '../../../common/logging/logging.config';
import { AuthService } from '../../auth';
import { USER_REPOSITORY, type UserRepository } from '../../users';
import {
  PLATFORM_REPOSITORY,
  type AdminActor,
  type PlatformRepository,
} from '../domain/platform.repository';

export interface AdminRequest extends Request {
  user: AuthenticatedUser;
  actor: AdminActor;
}

const POLICY = Symbol('platform_access');
type Policy = { roles: PlatformRole[]; stepUp: boolean };
export const PlatformAccess = (roles: PlatformRole[], stepUp = false) =>
  SetMetadata(POLICY, { roles, stepUp });

@Injectable()
export class PlatformGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly auth: AuthService,
    private readonly config: AppConfigService,
    @Inject(USER_REPOSITORY) private readonly users: UserRepository,
    @Inject(PLATFORM_REPOSITORY) private readonly store: PlatformRepository,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const policy = this.reflector.getAllAndOverride<Policy>(POLICY, [
      context.getHandler(),
      context.getClass(),
    ]);
    const req = context.switchToHttp().getRequest<AdminRequest>();
    const { user } = req;
    const current =
      user && user.authType !== 'api_token' ? await this.users.findById(user.id) : null;
    if (!current?.platformRole && !user?.platformRole) {
      throw new AppError('not_found', 'Resource not found');
    }
    if (!policy || user.impersonatedBy) {
      throw new AppError('forbidden', 'Platform session required');
    }
    const allowlist = this.config
      .get('PLATFORM_ADMIN_IP_ALLOWLIST')
      ?.split(',')
      .map((ip) => ip.trim())
      .filter(Boolean);
    const ip = req.ip?.replace(/^::ffff:/, '') ?? '';
    if (allowlist?.length && !allowlist.includes(ip)) {
      throw new AppError('forbidden', 'Platform access is unavailable from this address');
    }
    if (
      !current ||
      current.status !== 'active' ||
      !current.twoFactor.isEnabled ||
      current.platformRole !== user.platformRole ||
      !policy.roles.includes(current.platformRole) ||
      !(await this.auth.hasPlatformSession(user))
    ) {
      throw new AppError('forbidden', 'Insufficient platform access');
    }
    if (policy.stepUp && !(await this.store.hasElevation(user.id, user.sid, new Date()))) {
      throw new AppError('step_up_required', 'Confirm your password and authenticator code');
    }
    const key = req.get('Idempotency-Key')?.trim();
    if (key !== undefined && !/^[a-zA-Z0-9._:-]{1,128}$/.test(key)) {
      throw new AppError('validation_failed', 'Invalid idempotency key');
    }
    req.actor = {
      id: user.id,
      role: current.platformRole,
      ip,
      requestId: (req as RequestWithId).requestId ?? resolveRequestId(),
      userAgent: req.get('User-Agent') ?? null,
      key,
    };
    if (req.method === 'GET') {
      await this.store.logRead({
        actor: req.actor,
        action: 'read.' + req.path.split('/admin/').at(-1),
        targetId: String(req.params.id ?? ''),
        reason: 'Platform console read',
        input: null,
      });
    }
    return true;
  }
}
