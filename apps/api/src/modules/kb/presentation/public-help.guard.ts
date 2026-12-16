import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import type { Request, Response } from 'express';
import { AppConfigService } from '../../../common/config/app-config.service';
import { AppError } from '../../../common/errors/app-error.util';
import type { TenantContextData } from '../../../common/tenancy/tenant-context.util';
import { WorkspacesService } from '../../workspaces';

@Injectable()
export class PublicHelpGuard implements CanActivate {
  constructor(
    private readonly workspaces: WorkspacesService,
    private readonly config: AppConfigService,
  ) {}

  async canActivate(context: ExecutionContext) {
    const http = context.switchToHttp();
    const request = http.getRequest<Request & { tenant?: TenantContextData }>();
    const response = http.getResponse<Response>();
    const token = request.query.channel_token;
    if (token === undefined) {
      if (!this.config.get('FEATURE_MULTI_TENANT')) return true;
      request.tenant = await this.workspaces.resolveDefaultHelpCenter();
      return true;
    }
    if (typeof token !== 'string' || !token.trim() || token.length > 128) {
      throw new AppError('not_found', 'Help center unavailable');
    }
    const origin = request.headers.origin;
    const dashboard = new URL(this.config.get('DASHBOARD_URL')).origin;
    const { channel, tenant } = await this.workspaces.resolveWidgetChannel(token, undefined, {
      origin: origin === dashboard ? null : origin,
      onAllowedOrigin: (allowed) => {
        if (!allowed) return;
        response.setHeader('Access-Control-Allow-Origin', allowed);
        response.vary('Origin');
      },
    });
    if (channel.type !== 'web_chat') throw new AppError('not_found', 'Help center unavailable');
    if (tenant) request.tenant = { ...tenant, publicChannelToken: channel.publicToken };
    return true;
  }
}
