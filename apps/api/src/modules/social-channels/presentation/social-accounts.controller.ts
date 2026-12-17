import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Query,
} from '@nestjs/common';
import {
  connectOfficialSocialAccountRequestSchema,
  connectPersonalSocialAccountRequestSchema,
  listOutboundDeliveriesQuerySchema,
  objectIdSchema,
  reportPersonalAnomalyRequestSchema,
  sendZnsTemplateRequestSchema,
  type ChannelAccountDto,
  type ChannelCapabilitiesDto,
  type ConnectOfficialSocialAccountRequest,
  type ConnectPersonalSocialAccountRequest,
  type ListOutboundDeliveriesQuery,
  type OutboundDeliveryDto,
  type ReportPersonalAnomalyRequest,
  type SendZnsTemplateRequest,
} from '@kconnect/shared';
import { z } from 'zod';
import { CurrentUser, Public, Roles } from '../../../common/auth/auth.decorator';
import type { AuthenticatedUser } from '../../../common/auth/auth-user.types';
import { ZodValidationPipe } from '../../../common/http/zod-validation.pipe';
import { SocialAccountsService } from '../application/social-accounts.service';

const refreshTokenBodySchema = z
  .object({
    access_token: z.string().trim().min(8).max(4096),
    refresh_token: z.string().trim().min(8).max(4096).optional(),
    expires_in_seconds: z.number().int().min(60).max(31_536_000).optional(),
  })
  .strict();

const metaCallbackBodySchema = z
  .object({
    user_id: z.string().trim().min(1).max(128),
    workspace_id: objectIdSchema.optional(),
  })
  .passthrough();

@Controller('social')
export class SocialAccountsController {
  constructor(private readonly accounts: SocialAccountsService) {}

  @Roles('admin', 'manager', 'agent')
  @Get('accounts')
  async listAccounts(): Promise<{ items: ChannelAccountDto[]; personal_kill_switch: boolean }> {
    const items = await this.accounts.listAccounts();
    return { items, personal_kill_switch: this.accounts.isPersonalKillSwitchActive() };
  }

  @Roles('admin')
  @Post('accounts/official')
  @HttpCode(HttpStatus.CREATED)
  async connectOfficial(
    @CurrentUser() actor: AuthenticatedUser,
    @Body(new ZodValidationPipe(connectOfficialSocialAccountRequestSchema))
    body: ConnectOfficialSocialAccountRequest,
  ): Promise<ChannelAccountDto> {
    return this.accounts.connectOfficialAccount(actor, body);
  }

  @Roles('admin')
  @Post('accounts/personal')
  @HttpCode(HttpStatus.CREATED)
  async connectPersonal(
    @CurrentUser() actor: AuthenticatedUser,
    @Body(new ZodValidationPipe(connectPersonalSocialAccountRequestSchema))
    body: ConnectPersonalSocialAccountRequest,
  ): Promise<ChannelAccountDto> {
    return this.accounts.connectPersonalAccount(actor, body);
  }

  @Roles('admin')
  @Delete('accounts/:id')
  @HttpCode(HttpStatus.OK)
  async disconnectAccount(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id', new ZodValidationPipe(objectIdSchema)) id: string,
  ): Promise<{ disconnected: true }> {
    return this.accounts.disconnectAccount(actor, id);
  }

  @Roles('admin')
  @Post('accounts/:id/refresh-token')
  @HttpCode(HttpStatus.OK)
  async refreshZaloToken(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id', new ZodValidationPipe(objectIdSchema)) id: string,
    @Body(new ZodValidationPipe(refreshTokenBodySchema))
    body: z.infer<typeof refreshTokenBodySchema>,
  ): Promise<ChannelAccountDto> {
    return this.accounts.refreshZaloToken(actor, id, body);
  }

  @Roles('admin', 'manager')
  @Post('accounts/:id/anomaly')
  @HttpCode(HttpStatus.OK)
  async reportAnomaly(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id', new ZodValidationPipe(objectIdSchema)) id: string,
    @Body(new ZodValidationPipe(reportPersonalAnomalyRequestSchema))
    body: ReportPersonalAnomalyRequest,
  ): Promise<ChannelAccountDto> {
    return this.accounts.reportPersonalAnomaly(actor, id, body);
  }

  @Roles('admin', 'manager', 'agent')
  @Get('accounts/:id/capabilities')
  async getCapabilities(
    @Param('id', new ZodValidationPipe(objectIdSchema)) id: string,
    @Query('last_customer_message_at') lastCustomerMessageAt?: string,
    @Query('sender_type') senderType?: string,
  ): Promise<ChannelCapabilitiesDto> {
    return this.accounts.getCapabilities(id, {
      lastCustomerMessageAt: lastCustomerMessageAt ? new Date(lastCustomerMessageAt) : null,
      senderType: senderType === 'bot' ? 'bot' : 'agent',
    });
  }

  @Roles('admin', 'manager', 'agent')
  @Post('zns/send')
  @HttpCode(HttpStatus.OK)
  async sendZns(
    @CurrentUser() actor: AuthenticatedUser,
    @Body(new ZodValidationPipe(sendZnsTemplateRequestSchema)) body: SendZnsTemplateRequest,
  ): Promise<OutboundDeliveryDto> {
    return this.accounts.sendZnsTemplate(actor, body);
  }

  @Roles('admin', 'manager')
  @Get('deliveries')
  async listDeliveries(
    @Query(new ZodValidationPipe(listOutboundDeliveriesQuerySchema))
    query: ListOutboundDeliveriesQuery,
  ): Promise<{ items: OutboundDeliveryDto[] }> {
    return this.accounts.listDeliveries(query);
  }

  @Roles('admin', 'manager')
  @Post('deliveries/:id/retry')
  @HttpCode(HttpStatus.OK)
  async retryDelivery(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id', new ZodValidationPipe(objectIdSchema)) id: string,
  ): Promise<OutboundDeliveryDto> {
    return this.accounts.retryDelivery(actor, id);
  }

  @Public()
  @Post('facebook/callbacks/data-deletion')
  @HttpCode(HttpStatus.OK)
  async facebookDataDeletion(
    @Body(new ZodValidationPipe(metaCallbackBodySchema))
    body: z.infer<typeof metaCallbackBodySchema>,
  ): Promise<{ confirmation_code: string; deleted_identities: number; url: string }> {
    return this.accounts.handleMetaUserCallback({
      workspaceId: body.workspace_id,
      externalUserId: body.user_id,
      action: 'data_deletion',
    });
  }

  @Public()
  @Post('facebook/callbacks/deauthorize')
  @HttpCode(HttpStatus.OK)
  async facebookDeauthorize(
    @Body(new ZodValidationPipe(metaCallbackBodySchema))
    body: z.infer<typeof metaCallbackBodySchema>,
  ): Promise<{ confirmation_code: string; deleted_identities: number; url: string }> {
    return this.accounts.handleMetaUserCallback({
      workspaceId: body.workspace_id,
      externalUserId: body.user_id,
      action: 'deauthorize',
    });
  }
}
