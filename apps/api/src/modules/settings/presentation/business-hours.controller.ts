import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Req,
} from '@nestjs/common';
import {
  businessHoursIdParamSchema,
  createBusinessHoursRequestSchema,
  updateBusinessHoursRequestSchema,
  type BusinessHoursIdParam,
  type BusinessHoursResponse,
  type CreateBusinessHoursRequest,
  type UpdateBusinessHoursRequest,
} from '@kconnect/shared';
import type { Request } from 'express';
import { CurrentUser, RequirePermissions } from '../../../common/auth/auth.decorator';
import type { AuthenticatedUser } from '../../../common/auth/auth-user.types';
import { extractHttpAuditContext } from '../../../common/http/request-audit.util';
import { ZodValidationPipe } from '../../../common/http/zod-validation.pipe';
import { BusinessHoursService } from '../application/business-hours.service';
import { presentBusinessHours } from './settings.presenter';

@Controller('business-hours')
export class BusinessHoursController {
  constructor(private readonly service: BusinessHoursService) {}

  @Get()
  async list(): Promise<BusinessHoursResponse[]> {
    const items = await this.service.listAll();
    return items.map(presentBusinessHours);
  }

  @Post()
  @RequirePermissions('settings:write')
  @HttpCode(HttpStatus.CREATED)
  async create(
    @CurrentUser() actor: AuthenticatedUser,
    @Body(new ZodValidationPipe(createBusinessHoursRequestSchema))
    body: CreateBusinessHoursRequest,
    @Req() req: Request,
  ): Promise<BusinessHoursResponse> {
    const created = await this.service.create(actor, body, extractHttpAuditContext(req));
    return presentBusinessHours(created);
  }

  @Get(':id')
  async getById(
    @Param(new ZodValidationPipe(businessHoursIdParamSchema))
    params: BusinessHoursIdParam,
  ): Promise<BusinessHoursResponse> {
    const found = await this.service.getById(params.id);
    return presentBusinessHours(found);
  }

  @Patch(':id')
  @RequirePermissions('settings:write')
  async update(
    @CurrentUser() actor: AuthenticatedUser,
    @Param(new ZodValidationPipe(businessHoursIdParamSchema))
    params: BusinessHoursIdParam,
    @Body(new ZodValidationPipe(updateBusinessHoursRequestSchema))
    body: UpdateBusinessHoursRequest,
    @Req() req: Request,
  ): Promise<BusinessHoursResponse> {
    const updated = await this.service.update(actor, params.id, body, extractHttpAuditContext(req));
    return presentBusinessHours(updated);
  }

  @Delete(':id')
  @RequirePermissions('settings:write')
  @HttpCode(HttpStatus.OK)
  async remove(
    @CurrentUser() actor: AuthenticatedUser,
    @Param(new ZodValidationPipe(businessHoursIdParamSchema))
    params: BusinessHoursIdParam,
    @Req() req: Request,
  ): Promise<{ deleted: true }> {
    return this.service.remove(actor, params.id, extractHttpAuditContext(req));
  }
}
