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
} from '@nestjs/common';
import {
  createSavedViewRequestSchema,
  savedViewIdParamSchema,
  updateSavedViewRequestSchema,
  type CreateSavedViewRequest,
  type SavedViewResponse,
  type UpdateSavedViewRequest,
} from '@kconnect/shared';
import { CurrentUser } from '../../../common/auth/auth.decorator';
import type { AuthenticatedUser } from '../../../common/auth/auth-user.types';
import { ZodValidationPipe } from '../../../common/http/zod-validation.pipe';
import { SavedViewsService } from '../application/saved-views.service';
import type { SavedViewEntity } from '../domain/saved-view.entity';

function presentSavedView(entity: SavedViewEntity): SavedViewResponse {
  return {
    id: entity.id,
    name: entity.name,
    scope: entity.scope,
    owner_id: entity.ownerId,
    team_id: entity.teamId,
    filters: entity.filters,
    position: entity.position,
    created_at: entity.createdAt.toISOString(),
    updated_at: entity.updatedAt.toISOString(),
  };
}

@Controller('saved-views')
export class SavedViewsController {
  constructor(private readonly service: SavedViewsService) {}

  @Get()
  async list(@CurrentUser() actor: AuthenticatedUser): Promise<SavedViewResponse[]> {
    const items = await this.service.list(actor);
    return items.map(presentSavedView);
  }

  @Post()
  @HttpCode(HttpStatus.CREATED)
  async create(
    @CurrentUser() actor: AuthenticatedUser,
    @Body(new ZodValidationPipe(createSavedViewRequestSchema))
    body: CreateSavedViewRequest,
  ): Promise<SavedViewResponse> {
    const created = await this.service.create(actor, body);
    return presentSavedView(created);
  }

  @Patch(':id')
  async update(
    @CurrentUser() actor: AuthenticatedUser,
    @Param(new ZodValidationPipe(savedViewIdParamSchema))
    params: { id: string },
    @Body(new ZodValidationPipe(updateSavedViewRequestSchema))
    body: UpdateSavedViewRequest,
  ): Promise<SavedViewResponse> {
    const updated = await this.service.update(actor, params.id, body);
    return presentSavedView(updated);
  }

  @Delete(':id')
  @HttpCode(HttpStatus.OK)
  async remove(
    @CurrentUser() actor: AuthenticatedUser,
    @Param(new ZodValidationPipe(savedViewIdParamSchema))
    params: { id: string },
  ): Promise<{ deleted: true }> {
    return this.service.remove(actor, params.id);
  }
}
