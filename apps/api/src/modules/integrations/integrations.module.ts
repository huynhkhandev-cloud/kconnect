import { Global, Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { API_TOKEN_LOOKUP } from '../../common/auth/api-token-lookup.port';
import { AuditModule } from '../audit';
import { ApiTokensService } from './application/api-tokens.service';
import { OutboundWebhooksService } from './application/outbound-webhooks.service';
import { WebhookRetryJob } from './application/webhook-retry.job';
import { INTEGRATIONS_REPOSITORY } from './domain/integrations.repository';
import { WEBHOOK_HTTP_CLIENT } from './domain/webhook-http.port';
import { IntegrationsMongoRepository } from './infrastructure/integrations.mongo-repository';
import { ApiTokenDocument, ApiTokenSchema } from './infrastructure/schemas/api-token.schema';
import {
  WebhookDeliveryDocument,
  WebhookDeliverySchema,
} from './infrastructure/schemas/webhook-delivery.schema';
import {
  WebhookEndpointDocument,
  WebhookEndpointSchema,
} from './infrastructure/schemas/webhook-endpoint.schema';
import { DefaultWebhookHttpAdapter } from './infrastructure/webhook-http.adapter';
import { IntegrationsController } from './presentation/integrations.controller';

@Global()
@Module({
  imports: [
    MongooseModule.forFeature([
      { name: ApiTokenDocument.name, schema: ApiTokenSchema },
      { name: WebhookEndpointDocument.name, schema: WebhookEndpointSchema },
      { name: WebhookDeliveryDocument.name, schema: WebhookDeliverySchema },
    ]),
    AuditModule,
  ],
  controllers: [IntegrationsController],
  providers: [
    ApiTokensService,
    OutboundWebhooksService,
    WebhookRetryJob,
    { provide: INTEGRATIONS_REPOSITORY, useClass: IntegrationsMongoRepository },
    { provide: WEBHOOK_HTTP_CLIENT, useClass: DefaultWebhookHttpAdapter },
    { provide: API_TOKEN_LOOKUP, useExisting: ApiTokensService },
  ],
  exports: [ApiTokensService, OutboundWebhooksService, API_TOKEN_LOOKUP],
})
export class IntegrationsModule {}
