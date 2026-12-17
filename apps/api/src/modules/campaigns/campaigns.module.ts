import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { BillingModule } from '../billing';
import { CdpModule } from '../cdp';
import { CampaignsService } from './application/campaigns.service';
import { CAMPAIGN_MAIL_PROVIDER } from './domain/campaign-mail.port';
import { CAMPAIGNS_REPOSITORY } from './domain/campaigns.repository';
import { DefaultCampaignMailAdapter } from './infrastructure/mail/campaign-mail.adapter';
import { CampaignsMongoRepository } from './infrastructure/persistence/campaigns.mongo-repository';
import {
  CampaignRecipientSchema,
  CampaignRecipientSchemaModel,
  CampaignSchema,
  CampaignSchemaModel,
  MessageTemplateSchema,
  MessageTemplateSchemaModel,
  SendingDomainSchema,
  SendingDomainSchemaModel,
  SuppressionEntrySchema,
  SuppressionEntrySchemaModel,
} from './infrastructure/schemas/campaigns.schema';
import { CampaignsController } from './presentation/campaigns.controller';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: MessageTemplateSchemaModel.name, schema: MessageTemplateSchema },
      { name: SendingDomainSchemaModel.name, schema: SendingDomainSchema },
      { name: SuppressionEntrySchemaModel.name, schema: SuppressionEntrySchema },
      { name: CampaignSchemaModel.name, schema: CampaignSchema },
      { name: CampaignRecipientSchemaModel.name, schema: CampaignRecipientSchema },
    ]),
    BillingModule,
    CdpModule,
  ],
  controllers: [CampaignsController],
  providers: [
    { provide: CAMPAIGNS_REPOSITORY, useClass: CampaignsMongoRepository },
    { provide: CAMPAIGN_MAIL_PROVIDER, useClass: DefaultCampaignMailAdapter },
    CampaignsService,
  ],
  exports: [CampaignsService, CAMPAIGN_MAIL_PROVIDER],
})
export class CampaignsModule {}
