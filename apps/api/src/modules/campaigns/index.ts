export { CampaignsModule } from './campaigns.module';
export { CampaignsService } from './application/campaigns.service';
export {
  CAMPAIGN_MAIL_PROVIDER,
  type CampaignMailProvider,
  type CampaignMailSendInput,
  type CampaignMailSendResult,
} from './domain/campaign-mail.port';
