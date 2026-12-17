export { SocialChannelsModule } from './social-channels.module';
export { ZaloChannelAdapter } from './application/zalo-channel.adapter';
export { FacebookChannelAdapter } from './application/facebook-channel.adapter';
export { SocialAccountsService } from './application/social-accounts.service';
export {
  CHANNEL_ACCOUNT_REPOSITORY,
  CHANNEL_IDENTITY_REPOSITORY,
  OUTBOUND_DELIVERY_REPOSITORY,
  type ChannelAccountRepository,
  type ChannelIdentityRepository,
  type OutboundDeliveryRepository,
} from './domain/social-channel.repository';
export {
  ZALO_HTTP_CLIENT,
  FACEBOOK_HTTP_CLIENT,
  type ZaloHttpClient,
  type FacebookHttpClient,
} from './domain/social-http.port';
