import { Body, Controller, Get, HttpCode, HttpStatus, Param, Post, Query } from '@nestjs/common';
import {
  campaignWebhookEventRequestSchema,
  createCampaignRequestSchema,
  createMessageTemplateRequestSchema,
  createSendingDomainRequestSchema,
  createSuppressionRequestSchema,
  objectIdSchema,
  type CampaignChannel,
  type CampaignWebhookEventRequest,
  type CreateCampaignRequest,
  type CreateMessageTemplateRequest,
  type CreateSendingDomainRequest,
  type CreateSuppressionRequest,
} from '@kconnect/shared';
import { CurrentUser, Public, Roles } from '../../../common/auth/auth.decorator';
import type { AuthenticatedUser } from '../../../common/auth/auth-user.types';
import { RequiresFeature } from '../../../common/billing/billing.decorator';
import { ZodValidationPipe } from '../../../common/http/zod-validation.pipe';
import { CampaignsService, type CampaignPreflightReport } from '../application/campaigns.service';
import type {
  CampaignEntity,
  MessageTemplateEntity,
  SendingDomainEntity,
  SuppressionEntryEntity,
} from '../domain/campaigns.entity';

@Controller()
export class CampaignsController {
  constructor(private readonly campaigns: CampaignsService) {}

  // ---- Public One-Click Unsubscribe & Provider Webhooks (S10.7) ----

  @Public()
  @Get('u/:token')
  async unsubscribeGet(
    @Param('token') token: string,
  ): Promise<{ unsubscribed: true; address: string; channel: CampaignChannel }> {
    return this.campaigns.processPublicUnsubscribe(token);
  }

  @Public()
  @Post('u/:token')
  @HttpCode(HttpStatus.OK)
  async unsubscribePost(
    @Param('token') token: string,
  ): Promise<{ unsubscribed: true; address: string; channel: CampaignChannel }> {
    return this.campaigns.processPublicUnsubscribe(token);
  }

  @Public()
  @Post('campaigns/webhooks/provider')
  @HttpCode(HttpStatus.OK)
  async providerWebhook(
    @Body(new ZodValidationPipe(campaignWebhookEventRequestSchema))
    body: CampaignWebhookEventRequest,
  ): Promise<{ updated: boolean; recipient_status?: string }> {
    return this.campaigns.recordProviderEvent(body);
  }

  // ---- Templates (S10.1) ----

  @Roles('admin', 'manager', 'agent')
  @RequiresFeature('campaigns')
  @Get('templates')
  async listTemplates(): Promise<{ items: MessageTemplateEntity[] }> {
    const items = await this.campaigns.listTemplates();
    return { items };
  }

  @Roles('admin', 'manager')
  @RequiresFeature('campaigns')
  @Post('templates')
  @HttpCode(HttpStatus.CREATED)
  async createTemplate(
    @CurrentUser() actor: AuthenticatedUser,
    @Body(new ZodValidationPipe(createMessageTemplateRequestSchema))
    body: CreateMessageTemplateRequest,
  ): Promise<MessageTemplateEntity> {
    return this.campaigns.createTemplate(actor, body);
  }

  // ---- Sending Domains (S10.2) ----

  @Roles('admin', 'manager')
  @RequiresFeature('campaigns')
  @Get('sending-domains')
  async listDomains(): Promise<{ items: SendingDomainEntity[] }> {
    const items = await this.campaigns.listSendingDomains();
    return { items };
  }

  @Roles('admin')
  @RequiresFeature('campaigns')
  @Post('sending-domains')
  @HttpCode(HttpStatus.CREATED)
  async createDomain(
    @Body(new ZodValidationPipe(createSendingDomainRequestSchema)) body: CreateSendingDomainRequest,
  ): Promise<SendingDomainEntity> {
    return this.campaigns.createSendingDomain(body);
  }

  @Roles('admin')
  @RequiresFeature('campaigns')
  @Post('sending-domains/:id/verify')
  @HttpCode(HttpStatus.OK)
  async verifyDomain(
    @Param('id', new ZodValidationPipe(objectIdSchema)) id: string,
  ): Promise<SendingDomainEntity> {
    return this.campaigns.verifySendingDomain(id);
  }

  // ---- Suppressions (S10.7) ----

  @Roles('admin', 'manager')
  @RequiresFeature('campaigns')
  @Get('suppressions')
  async listSuppressions(
    @Query('channel') channel?: CampaignChannel,
  ): Promise<{ items: SuppressionEntryEntity[] }> {
    const items = await this.campaigns.listSuppressions(channel);
    return { items };
  }

  @Roles('admin', 'manager')
  @RequiresFeature('campaigns')
  @Post('suppressions')
  @HttpCode(HttpStatus.CREATED)
  async addSuppression(
    @Body(new ZodValidationPipe(createSuppressionRequestSchema)) body: CreateSuppressionRequest,
  ): Promise<SuppressionEntryEntity> {
    return this.campaigns.addSuppression(body);
  }

  // ---- Campaigns Lifecycle & Analytics (S10.3–S10.7) ----

  @Roles('admin', 'manager', 'agent')
  @RequiresFeature('campaigns')
  @Get('campaigns')
  async listCampaigns(): Promise<{ items: CampaignEntity[] }> {
    const items = await this.campaigns.listCampaigns();
    return { items };
  }

  @Roles('admin', 'manager')
  @RequiresFeature('campaigns')
  @Post('campaigns')
  @HttpCode(HttpStatus.CREATED)
  async createCampaign(
    @CurrentUser() actor: AuthenticatedUser,
    @Body(new ZodValidationPipe(createCampaignRequestSchema)) body: CreateCampaignRequest,
  ): Promise<CampaignEntity> {
    return this.campaigns.createCampaign(actor, body);
  }

  @Roles('admin', 'manager')
  @RequiresFeature('campaigns')
  @Post('campaigns/:id/preflight')
  @HttpCode(HttpStatus.OK)
  async preflight(
    @Param('id', new ZodValidationPipe(objectIdSchema)) id: string,
  ): Promise<CampaignPreflightReport> {
    return this.campaigns.preflightCampaign(id);
  }

  @Roles('admin', 'manager')
  @RequiresFeature('campaigns')
  @Post('campaigns/:id/send')
  @HttpCode(HttpStatus.OK)
  async send(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id', new ZodValidationPipe(objectIdSchema)) id: string,
  ): Promise<CampaignEntity> {
    return this.campaigns.sendCampaign(actor, id);
  }

  @Roles('admin', 'manager')
  @RequiresFeature('campaigns')
  @Post('campaigns/:id/pause')
  @HttpCode(HttpStatus.OK)
  async pause(
    @Param('id', new ZodValidationPipe(objectIdSchema)) id: string,
  ): Promise<CampaignEntity> {
    return this.campaigns.transitionCampaignStatus(id, 'paused');
  }

  @Roles('admin', 'manager')
  @RequiresFeature('campaigns')
  @Post('campaigns/:id/resume')
  @HttpCode(HttpStatus.OK)
  async resume(
    @Param('id', new ZodValidationPipe(objectIdSchema)) id: string,
  ): Promise<CampaignEntity> {
    return this.campaigns.transitionCampaignStatus(id, 'sending');
  }

  @Roles('admin', 'manager')
  @RequiresFeature('campaigns')
  @Post('campaigns/:id/cancel')
  @HttpCode(HttpStatus.OK)
  async cancel(
    @Param('id', new ZodValidationPipe(objectIdSchema)) id: string,
  ): Promise<CampaignEntity> {
    return this.campaigns.transitionCampaignStatus(id, 'cancelled');
  }

  @Roles('admin', 'manager', 'agent')
  @RequiresFeature('campaigns')
  @Get('campaigns/:id/stats')
  async stats(
    @Param('id', new ZodValidationPipe(objectIdSchema)) id: string,
  ): Promise<Awaited<ReturnType<CampaignsService['getCampaignStats']>>> {
    return this.campaigns.getCampaignStats(id);
  }
}
