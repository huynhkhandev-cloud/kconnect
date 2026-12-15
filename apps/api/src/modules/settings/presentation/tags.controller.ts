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
  createTagRequestSchema,
  listTagsQuerySchema,
  tagIdParamSchema,
  updateTagRequestSchema,
  type CreateTagRequest,
  type ListTagsQuery,
  type TagResponse,
  type UpdateTagRequest,
} from '@kconnect/shared';
import type { Request } from 'express';
import { CurrentUser, Roles } from '../../../common/auth/auth.decorator';
import type { AuthenticatedUser } from '../../../common/auth/auth-user.types';
import { extractHttpAuditContext } from '../../../common/http/request-audit.util';
import { ZodValidationPipe } from '../../../common/http/zod-validation.pipe';
import { TagsService } from '../application/tags.service';
import { presentTag } from './settings.presenter';

@Controller('tags')
export class TagsController {
  constructor(private readonly service: TagsService) {}

  @Get()
  async list(
    @Query(new ZodValidationPipe(listTagsQuerySchema))
    query: ListTagsQuery,
  ): Promise<TagResponse[]> {
    const items = await this.service.list(query);
    return items.map(presentTag);
  }

  @Post()
  @Roles('manager', 'admin')
  @HttpCode(HttpStatus.CREATED)
  async create(
    @CurrentUser() actor: AuthenticatedUser,
    @Body(new ZodValidationPipe(createTagRequestSchema))
    body: CreateTagRequest,
    @Req() req: Request,
  ): Promise<TagResponse> {
    const created = await this.service.create(actor, body, extractHttpAuditContext(req));
    return presentTag(created);
  }

  @Patch(':id')
  @Roles('manager', 'admin')
  async update(
    @CurrentUser() actor: AuthenticatedUser,
    @Param(new ZodValidationPipe(tagIdParamSchema))
    params: { id: string },
    @Body(new ZodValidationPipe(updateTagRequestSchema))
    body: UpdateTagRequest,
    @Req() req: Request,
  ): Promise<TagResponse> {
    const updated = await this.service.update(actor, params.id, body, extractHttpAuditContext(req));
    return presentTag(updated);
  }

  @Delete(':id')
  @Roles('manager', 'admin')
  @HttpCode(HttpStatus.OK)
  async remove(
    @CurrentUser() actor: AuthenticatedUser,
    @Param(new ZodValidationPipe(tagIdParamSchema))
    params: { id: string },
    @Req() req: Request,
  ): Promise<{ deleted: true }> {
    return this.service.remove(actor, params.id, extractHttpAuditContext(req));
  }
}
