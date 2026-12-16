import { Inject, Injectable, type CanActivate, type ExecutionContext } from '@nestjs/common';
import type { Request } from 'express';
import {
  PLATFORM_POLICY,
  type PlatformPolicyPort,
} from '../../../common/config/platform-policy.port';
import { AppError } from '../../../common/errors/app-error.util';

@Injectable()
export class MaintenanceGuard implements CanActivate {
  constructor(@Inject(PLATFORM_POLICY) private readonly settings: PlatformPolicyPort) {}

  async canActivate(context: ExecutionContext) {
    if (context.getType() !== 'http') return true;
    const req = context.switchToHttp().getRequest<Request>();
    if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return true;
    const path = req.path.replace(/^\/api\/v1/, '');
    if (
      path.startsWith('/admin/') ||
      path === '/webhooks/sepay' ||
      /^\/auth\/(login|logout|logout-all|refresh|switch-workspace|2fa\/challenge)$/.test(path)
    )
      return true;
    const policy = await this.settings.policy();
    if (policy.maintenance_mode && policy.maintenance_read_only) {
      throw new AppError('service_unavailable', policy.maintenance_message);
    }
    return true;
  }
}
