import { AllowSupport } from '../../../common/tenancy/support-access.port';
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
  createChannelRequestSchema,
  listChannelsQuerySchema,
  objectIdSchema,
  updateChannelRequestSchema,
  type ChannelEmbedSnippetResponse,
  type ChannelResponse,
  type CreateChannelRequest,
  type ListChannelsQuery,
  type RotateChannelTokenResponse,
  type RotateIdentitySecretResponse,
  type UpdateChannelRequest,
} from '@kconnect/shared';
import type { Request } from 'express';
import { CurrentUser, Roles } from '../../../common/auth/auth.decorator';
import type { AuthenticatedUser } from '../../../common/auth/auth-user.types';
import { EnforceLimit } from '../../../common/billing/billing.decorator';
import { extractHttpAuditContext } from '../../../common/http/request-audit.util';
import { ZodValidationPipe } from '../../../common/http/zod-validation.pipe';
import { ChannelsService } from '../application/channels.service';
import { presentChannel } from './channels.presenter';

@Controller('channels')
@Roles('admin')
export class ChannelsController {
  constructor(private readonly channelsService: ChannelsService) {}

  @Get()
  @AllowSupport()
  async listChannels(
    @Query(new ZodValidationPipe(listChannelsQuerySchema)) query: ListChannelsQuery,
  ): Promise<ChannelResponse[]> {
    const channels = await this.channelsService.listChannels(query);
    return channels.map(presentChannel);
  }

  @Post()
  @EnforceLimit('web_chat_channels')
  @HttpCode(HttpStatus.CREATED)
  async createChannel(
    @CurrentUser() actor: AuthenticatedUser,
    @Body(new ZodValidationPipe(createChannelRequestSchema)) body: CreateChannelRequest,
    @Req() req: Request,
  ): Promise<ChannelResponse> {
    const channel = await this.channelsService.createChannel(
      actor,
      body,
      extractHttpAuditContext(req),
    );
    return presentChannel(channel);
  }

  @Get(':id')
  @AllowSupport()
  async getChannel(
    @Param('id', new ZodValidationPipe(objectIdSchema)) id: string,
  ): Promise<ChannelResponse> {
    const channel = await this.channelsService.getChannelById(id);
    return presentChannel(channel);
  }

  @Patch(':id')
  @AllowSupport()
  async updateChannel(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id', new ZodValidationPipe(objectIdSchema)) id: string,
    @Body(new ZodValidationPipe(updateChannelRequestSchema)) body: UpdateChannelRequest,
    @Req() req: Request,
  ): Promise<ChannelResponse> {
    const channel = await this.channelsService.updateChannel(
      actor,
      id,
      body,
      extractHttpAuditContext(req),
    );
    return presentChannel(channel);
  }

  @Delete(':id')
  async deleteChannel(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id', new ZodValidationPipe(objectIdSchema)) id: string,
    @Req() req: Request,
  ): Promise<{ deleted: true }> {
    return this.channelsService.deleteChannel(actor, id, extractHttpAuditContext(req));
  }

  @Post(':id/rotate-token')
  @HttpCode(HttpStatus.OK)
  async rotatePublicToken(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id', new ZodValidationPipe(objectIdSchema)) id: string,
    @Req() req: Request,
  ): Promise<RotateChannelTokenResponse> {
    return this.channelsService.rotatePublicToken(actor, id, extractHttpAuditContext(req));
  }

  @Post(':id/rotate-identity-secret')
  @HttpCode(HttpStatus.OK)
  async rotateIdentitySecret(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id', new ZodValidationPipe(objectIdSchema)) id: string,
    @Req() req: Request,
  ): Promise<RotateIdentitySecretResponse> {
    return this.channelsService.rotateIdentitySecret(actor, id, extractHttpAuditContext(req));
  }

  @Get(':id/embed-snippet')
  async getEmbedSnippet(
    @Param('id', new ZodValidationPipe(objectIdSchema)) id: string,
  ): Promise<ChannelEmbedSnippetResponse> {
    return this.channelsService.getEmbedSnippet(id);
  }
}
