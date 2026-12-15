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
} from '@nestjs/common';
import {
  cannedResponseIdParamSchema,
  createCannedResponseRequestSchema,
  listCannedResponsesQuerySchema,
  updateCannedResponseRequestSchema,
  type CannedResponseDto,
  type CannedResponseIdParam,
  type CreateCannedResponseRequest,
  type ListCannedResponsesQuery,
  type UpdateCannedResponseRequest,
} from '@kconnect/shared';
import { CurrentUser } from '../../../common/auth/auth.decorator';
import type { AuthenticatedUser } from '../../../common/auth/auth-user.types';
import { EnforceLimit } from '../../../common/billing/billing.decorator';
import { ZodValidationPipe } from '../../../common/http/zod-validation.pipe';
import { CannedResponsesService } from '../application/canned-responses.service';
import { presentCannedResponse } from './settings.presenter';

@Controller('canned-responses')
export class CannedResponsesController {
  constructor(private readonly service: CannedResponsesService) {}

  @Get()
  async list(
    @CurrentUser() actor: AuthenticatedUser,
    @Query(new ZodValidationPipe(listCannedResponsesQuerySchema))
    query: ListCannedResponsesQuery,
  ): Promise<CannedResponseDto[]> {
    const items = await this.service.list(actor, query);
    return items.map(presentCannedResponse);
  }

  @Post()
  @EnforceLimit('canned_responses')
  @HttpCode(HttpStatus.CREATED)
  async create(
    @CurrentUser() actor: AuthenticatedUser,
    @Body(new ZodValidationPipe(createCannedResponseRequestSchema))
    body: CreateCannedResponseRequest,
  ): Promise<CannedResponseDto> {
    const created = await this.service.create(actor, body);
    return presentCannedResponse(created);
  }

  @Get(':id')
  async getById(
    @CurrentUser() actor: AuthenticatedUser,
    @Param(new ZodValidationPipe(cannedResponseIdParamSchema))
    params: CannedResponseIdParam,
  ): Promise<CannedResponseDto> {
    const found = await this.service.getById(actor, params.id);
    return presentCannedResponse(found);
  }

  @Patch(':id')
  async update(
    @CurrentUser() actor: AuthenticatedUser,
    @Param(new ZodValidationPipe(cannedResponseIdParamSchema))
    params: CannedResponseIdParam,
    @Body(new ZodValidationPipe(updateCannedResponseRequestSchema))
    body: UpdateCannedResponseRequest,
  ): Promise<CannedResponseDto> {
    const updated = await this.service.update(actor, params.id, body);
    return presentCannedResponse(updated);
  }

  @Delete(':id')
  @HttpCode(HttpStatus.OK)
  async remove(
    @CurrentUser() actor: AuthenticatedUser,
    @Param(new ZodValidationPipe(cannedResponseIdParamSchema))
    params: CannedResponseIdParam,
  ): Promise<{ deleted: true }> {
    return this.service.remove(actor, params.id);
  }
}
