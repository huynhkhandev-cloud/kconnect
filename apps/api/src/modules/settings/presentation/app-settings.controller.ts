import { Body, Controller, Get, Param, Put, Req } from '@nestjs/common';
import {
  appSettingKeyParamSchema,
  updateAppSettingRequestSchema,
  type AppSettingResponse,
  type UpdateAppSettingRequest,
} from '@kconnect/shared';
import type { Request } from 'express';
import { CurrentUser, RequirePermissions } from '../../../common/auth/auth.decorator';
import type { AuthenticatedUser } from '../../../common/auth/auth-user.types';
import { extractHttpAuditContext } from '../../../common/http/request-audit.util';
import { ZodValidationPipe } from '../../../common/http/zod-validation.pipe';
import { AppSettingsService } from '../application/app-settings.service';
import { presentAppSetting } from './settings.presenter';

@Controller('app-settings')
export class AppSettingsController {
  constructor(private readonly service: AppSettingsService) {}

  @Get()
  @RequirePermissions('settings:read')
  async list(): Promise<AppSettingResponse[]> {
    const items = await this.service.listAll();
    return items.map(presentAppSetting);
  }

  @Put(':key')
  @RequirePermissions('settings:write')
  async upsert(
    @CurrentUser() actor: AuthenticatedUser,
    @Param(new ZodValidationPipe(appSettingKeyParamSchema))
    params: { key: string },
    @Body(new ZodValidationPipe(updateAppSettingRequestSchema))
    body: UpdateAppSettingRequest,
    @Req() req: Request,
  ): Promise<AppSettingResponse> {
    const updated = await this.service.upsert(
      actor,
      params.key,
      body.value,
      extractHttpAuditContext(req),
    );
    return presentAppSetting(updated);
  }
}
