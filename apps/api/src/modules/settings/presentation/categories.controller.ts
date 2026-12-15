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
  Put,
  Query,
  Req,
} from '@nestjs/common';
import {
  categoryIdParamSchema,
  createCategoryRequestSchema,
  listCategoriesQuerySchema,
  reorderCategoriesRequestSchema,
  updateCategoryRequestSchema,
  type CategoryResponse,
  type CreateCategoryRequest,
  type ListCategoriesQuery,
  type ReorderCategoriesRequest,
  type UpdateCategoryRequest,
} from '@kconnect/shared';
import type { Request } from 'express';
import { CurrentUser, RequirePermissions } from '../../../common/auth/auth.decorator';
import type { AuthenticatedUser } from '../../../common/auth/auth-user.types';
import { extractHttpAuditContext } from '../../../common/http/request-audit.util';
import { ZodValidationPipe } from '../../../common/http/zod-validation.pipe';
import { CategoriesService } from '../application/categories.service';
import { presentCategory } from './settings.presenter';

@Controller('categories')
export class CategoriesController {
  constructor(private readonly service: CategoriesService) {}

  @Get()
  async list(
    @Query(new ZodValidationPipe(listCategoriesQuerySchema))
    query: ListCategoriesQuery,
  ): Promise<CategoryResponse[]> {
    const items = await this.service.list(query.include_inactive ?? false);
    return items.map(presentCategory);
  }

  @Post()
  @RequirePermissions('settings:write')
  @HttpCode(HttpStatus.CREATED)
  async create(
    @CurrentUser() actor: AuthenticatedUser,
    @Body(new ZodValidationPipe(createCategoryRequestSchema))
    body: CreateCategoryRequest,
    @Req() req: Request,
  ): Promise<CategoryResponse> {
    const created = await this.service.create(actor, body, extractHttpAuditContext(req));
    return presentCategory(created);
  }

  @Put('reorder')
  @RequirePermissions('settings:write')
  async reorder(
    @CurrentUser() actor: AuthenticatedUser,
    @Body(new ZodValidationPipe(reorderCategoriesRequestSchema))
    body: ReorderCategoriesRequest,
    @Req() req: Request,
  ): Promise<CategoryResponse[]> {
    const updated = await this.service.reorder(actor, body, extractHttpAuditContext(req));
    return updated.map(presentCategory);
  }

  @Get(':id')
  async getById(
    @Param(new ZodValidationPipe(categoryIdParamSchema))
    params: {
      id: string;
    },
  ): Promise<CategoryResponse> {
    const found = await this.service.getById(params.id);
    return presentCategory(found);
  }

  @Patch(':id')
  @RequirePermissions('settings:write')
  async update(
    @CurrentUser() actor: AuthenticatedUser,
    @Param(new ZodValidationPipe(categoryIdParamSchema))
    params: { id: string },
    @Body(new ZodValidationPipe(updateCategoryRequestSchema))
    body: UpdateCategoryRequest,
    @Req() req: Request,
  ): Promise<CategoryResponse> {
    const updated = await this.service.update(actor, params.id, body, extractHttpAuditContext(req));
    return presentCategory(updated);
  }

  @Delete(':id')
  @RequirePermissions('settings:write')
  @HttpCode(HttpStatus.OK)
  async remove(
    @CurrentUser() actor: AuthenticatedUser,
    @Param(new ZodValidationPipe(categoryIdParamSchema))
    params: { id: string },
    @Req() req: Request,
  ): Promise<{ deleted: true }> {
    return this.service.remove(actor, params.id, extractHttpAuditContext(req));
  }
}
