export { SocialChannelsModule } from './social-channels.module';
export { ZaloChannelAdapter } from './application/zalo-channel.adapter';
export { FacebookChannelAdapter } from './application/facebook-channel.adapter';
export {
  ZALO_HTTP_CLIENT,
  FACEBOOK_HTTP_CLIENT,
  type ZaloHttpClient,
  type FacebookHttpClient,
} from './domain/social-http.port';
