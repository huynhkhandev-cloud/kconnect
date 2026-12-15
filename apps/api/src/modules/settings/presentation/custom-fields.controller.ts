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
  Query,
  Req,
} from '@nestjs/common';
import {
  createCustomFieldRequestSchema,
  customFieldIdParamSchema,
  listCustomFieldsQuerySchema,
  updateCustomFieldRequestSchema,
  type CreateCustomFieldRequest,
  type CustomFieldDefinitionResponse,
  type ListCustomFieldsQuery,
  type UpdateCustomFieldRequest,
} from '@kconnect/shared';
import type { Request } from 'express';
import { CurrentUser, RequirePermissions } from '../../../common/auth/auth.decorator';
import type { AuthenticatedUser } from '../../../common/auth/auth-user.types';
import { EnforceLimit } from '../../../common/billing/billing.decorator';
import { extractHttpAuditContext } from '../../../common/http/request-audit.util';
import { ZodValidationPipe } from '../../../common/http/zod-validation.pipe';
import { CustomFieldsService } from '../application/custom-fields.service';
import { presentCustomFieldDefinition } from './settings.presenter';

@Controller('custom-fields')
export class CustomFieldsController {
  constructor(private readonly service: CustomFieldsService) {}

  @Get()
  async list(
    @Query(new ZodValidationPipe(listCustomFieldsQuerySchema))
    query: ListCustomFieldsQuery,
  ): Promise<CustomFieldDefinitionResponse[]> {
    const items = await this.service.list(query);
    return items.map(presentCustomFieldDefinition);
  }

  @Post()
  @RequirePermissions('settings:write')
  @EnforceLimit('custom_fields')
  @HttpCode(HttpStatus.CREATED)
  async create(
    @CurrentUser() actor: AuthenticatedUser,
    @Body(new ZodValidationPipe(createCustomFieldRequestSchema))
    body: CreateCustomFieldRequest,
    @Req() req: Request,
  ): Promise<CustomFieldDefinitionResponse> {
    const created = await this.service.create(actor, body, extractHttpAuditContext(req));
    return presentCustomFieldDefinition(created);
  }

  @Patch(':id')
  @RequirePermissions('settings:write')
  async update(
    @CurrentUser() actor: AuthenticatedUser,
    @Param(new ZodValidationPipe(customFieldIdParamSchema))
    params: { id: string },
    @Body(new ZodValidationPipe(updateCustomFieldRequestSchema))
    body: UpdateCustomFieldRequest,
    @Req() req: Request,
  ): Promise<CustomFieldDefinitionResponse> {
    const updated = await this.service.update(actor, params.id, body, extractHttpAuditContext(req));
    return presentCustomFieldDefinition(updated);
  }

  @Delete(':id')
  @RequirePermissions('settings:write')
  @HttpCode(HttpStatus.OK)
  async remove(
    @CurrentUser() actor: AuthenticatedUser,
    @Param(new ZodValidationPipe(customFieldIdParamSchema))
    params: { id: string },
    @Req() req: Request,
  ): Promise<{ deleted: true }> {
    return this.service.remove(actor, params.id, extractHttpAuditContext(req));
  }
}
