import { WorkspacesService } from '../../workspaces';
import type { TenantContextData } from '../../../common/tenancy/tenant-context.util';
import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import type { Request, Response } from 'express';
import { verifyWidgetSessionToken } from '../../../common/auth/widget-session-token.util';
import { AppConfigService } from '../../../common/config/app-config.service';
import { AppError } from '../../../common/errors/app-error.util';
import { isOriginAllowedForChannel } from '../../channels';
import type { WidgetSessionContext } from '../application/widget.service';

export interface WidgetAuthenticatedRequest extends Request {
  tenant?: TenantContextData;
  widgetSession?: WidgetSessionContext;
}

export function applyWidgetCorsHeaders(res: Response, origin: string | null): void {
  res.setHeader('X-Widget-Min-Version', '1.0.0');
  if (origin) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PATCH, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-Widget-Session');
  }
}

@Injectable()
export class WidgetSessionGuard implements CanActivate {
  constructor(
    private readonly config: AppConfigService,
    private readonly workspaces: WorkspacesService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    if (typeof context.getType === 'function' && context.getType() !== 'http') {
      return true;
    }

    const req = context.switchToHttp().getRequest<WidgetAuthenticatedRequest>();
    const res = context.switchToHttp().getResponse<Response>();

    const header = req.headers['x-widget-session'];
    const token = Array.isArray(header) ? header[0] : header;
    if (typeof token !== 'string' || token.trim().length === 0) {
      throw new AppError('unauthenticated', 'Missing X-Widget-Session header');
    }

    const claims = verifyWidgetSessionToken(token.trim(), this.config.get('JWT_ACCESS_SECRET'));
    const { channel, tenant } = await this.workspaces.resolveWidgetChannel(
      claims.channelToken,
      claims.channelId,
    );
    req.tenant = tenant ?? undefined;

    const rawOrigin = req.headers.origin;
    const origin =
      typeof rawOrigin === 'string' && rawOrigin.trim().length > 0 ? rawOrigin.trim() : null;
    if (origin && !isOriginAllowedForChannel(channel, origin)) {
      throw new AppError('origin_not_allowed', 'Request origin is not permitted for this channel');
    }

    applyWidgetCorsHeaders(res, origin);

    req.widgetSession = {
      contactId: claims.contactId,
      channelId: claims.channelId,
      visitorId: claims.visitorId,
      channel,
    };

    return true;
  }
}
