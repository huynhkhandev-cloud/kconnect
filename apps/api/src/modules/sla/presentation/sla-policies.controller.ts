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
  createSlaPolicyRequestSchema,
  slaPolicyIdParamSchema,
  updateSlaPolicyRequestSchema,
  type CreateSlaPolicyRequest,
  type SlaPolicyResponse,
  type UpdateSlaPolicyRequest,
} from '@kconnect/shared';
import type { Request } from 'express';
import { CurrentUser, RequirePermissions, Roles } from '../../../common/auth/auth.decorator';
import type { AuthenticatedUser } from '../../../common/auth/auth-user.types';
import { EnforceLimit } from '../../../common/billing/billing.decorator';
import { extractHttpAuditContext } from '../../../common/http/request-audit.util';
import { ZodValidationPipe } from '../../../common/http/zod-validation.pipe';
import { SlaPoliciesService } from '../application/sla-policies.service';
import { presentSlaPolicy } from './sla-policies.presenter';

@Controller('sla-policies')
export class SlaPoliciesController {
  constructor(private readonly service: SlaPoliciesService) {}

  @Get()
  @Roles('manager', 'admin')
  async list(): Promise<SlaPolicyResponse[]> {
    const items = await this.service.list(true);
    return items.map(presentSlaPolicy);
  }

  @Post()
  @RequirePermissions('settings:write')
  @EnforceLimit('sla_policies')
  @HttpCode(HttpStatus.CREATED)
  async create(
    @CurrentUser() actor: AuthenticatedUser,
    @Body(new ZodValidationPipe(createSlaPolicyRequestSchema))
    body: CreateSlaPolicyRequest,
    @Req() req: Request,
  ): Promise<SlaPolicyResponse> {
    const created = await this.service.create(actor, body, extractHttpAuditContext(req));
    return presentSlaPolicy(created);
  }

  @Get(':id')
  @Roles('manager', 'admin')
  async getById(
    @Param(new ZodValidationPipe(slaPolicyIdParamSchema))
    params: {
      id: string;
    },
  ): Promise<SlaPolicyResponse> {
    const found = await this.service.getById(params.id);
    return presentSlaPolicy(found);
  }

  @Patch(':id')
  @RequirePermissions('settings:write')
  async update(
    @CurrentUser() actor: AuthenticatedUser,
    @Param(new ZodValidationPipe(slaPolicyIdParamSchema))
    params: { id: string },
    @Body(new ZodValidationPipe(updateSlaPolicyRequestSchema))
    body: UpdateSlaPolicyRequest,
    @Req() req: Request,
  ): Promise<SlaPolicyResponse> {
    const updated = await this.service.update(actor, params.id, body, extractHttpAuditContext(req));
    return presentSlaPolicy(updated);
  }

  @Delete(':id')
  @RequirePermissions('settings:write')
  @HttpCode(HttpStatus.OK)
  async remove(
    @CurrentUser() actor: AuthenticatedUser,
    @Param(new ZodValidationPipe(slaPolicyIdParamSchema))
    params: { id: string },
    @Req() req: Request,
  ): Promise<{ deleted: true }> {
    return this.service.remove(actor, params.id, extractHttpAuditContext(req));
  }
}
