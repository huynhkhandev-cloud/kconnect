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
  createApiTokenSchema,
  createWebhookEndpointSchema,
  objectIdSchema,
  updateWebhookEndpointSchema,
  type CreateApiTokenInput,
  type CreateWebhookEndpointInput,
  type UpdateWebhookEndpointInput,
} from '@kconnect/shared';
import type { AuthenticatedUser } from '../../../common/auth/auth-user.types';
import { CurrentUser, Roles } from '../../../common/auth/auth.decorator';
import { RequiresFeature } from '../../../common/billing/billing.decorator';
import { ZodValidationPipe } from '../../../common/http/zod-validation.pipe';
import { ApiTokensService } from '../application/api-tokens.service';
import { OutboundWebhooksService } from '../application/outbound-webhooks.service';

@Controller('integrations')
@Roles('admin')
@RequiresFeature('api_access')
export class IntegrationsController {
  constructor(
    private readonly tokensService: ApiTokensService,
    private readonly webhooksService: OutboundWebhooksService,
  ) {}

  // ---- API Tokens ----

  @Get('api-tokens')
  listApiTokens() {
    return this.tokensService.listTokens();
  }

  @Post('api-tokens')
  createApiToken(
    @CurrentUser() actor: AuthenticatedUser,
    @Body(new ZodValidationPipe(createApiTokenSchema)) body: CreateApiTokenInput,
  ) {
    return this.tokensService.createToken(actor, body);
  }

  @Delete('api-tokens/:id')
  revokeApiToken(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id', new ZodValidationPipe(objectIdSchema)) id: string,
  ) {
    return this.tokensService.revokeToken(actor, id);
  }

  // ---- Outbound Webhooks ----

  @Get('webhooks')
  listWebhooks() {
    return this.webhooksService.listEndpoints();
  }

  @Post('webhooks')
  createWebhook(
    @CurrentUser() actor: AuthenticatedUser,
    @Body(new ZodValidationPipe(createWebhookEndpointSchema)) body: CreateWebhookEndpointInput,
  ) {
    return this.webhooksService.createEndpoint(actor, body);
  }

  @Patch('webhooks/:id')
  updateWebhook(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id', new ZodValidationPipe(objectIdSchema)) id: string,
    @Body(new ZodValidationPipe(updateWebhookEndpointSchema)) body: UpdateWebhookEndpointInput,
  ) {
    return this.webhooksService.updateEndpoint(actor, id, body);
  }

  @Delete('webhooks/:id')
  deleteWebhook(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id', new ZodValidationPipe(objectIdSchema)) id: string,
  ) {
    return this.webhooksService.deleteEndpoint(actor, id);
  }

  @Post('webhooks/:id/test')
  @HttpCode(HttpStatus.OK)
  testWebhook(@Param('id', new ZodValidationPipe(objectIdSchema)) id: string) {
    return this.webhooksService.sendTestPing(id);
  }

  @Get('webhooks/:id/deliveries')
  listDeliveries(@Param('id', new ZodValidationPipe(objectIdSchema)) id: string) {
    return this.webhooksService.listDeliveries(id, 50);
  }
}
