import { Module } from '@nestjs/common';
import { ChannelsModule } from '../channels';
import { ContactsModule } from '../contacts';
import { TicketsModule } from '../tickets';
import { FacebookChannelAdapter } from './application/facebook-channel.adapter';
import { ZaloChannelAdapter } from './application/zalo-channel.adapter';
import { FACEBOOK_HTTP_CLIENT, ZALO_HTTP_CLIENT } from './domain/social-http.port';
import {
  DefaultFacebookHttpAdapter,
  DefaultZaloHttpAdapter,
} from './infrastructure/social-http.adapter';
import { SocialChannelsController } from './presentation/social-channels.controller';

@Module({
  imports: [ChannelsModule, ContactsModule, TicketsModule],
  controllers: [SocialChannelsController],
  providers: [
    ZaloChannelAdapter,
    FacebookChannelAdapter,
    { provide: ZALO_HTTP_CLIENT, useClass: DefaultZaloHttpAdapter },
    { provide: FACEBOOK_HTTP_CLIENT, useClass: DefaultFacebookHttpAdapter },
  ],
  exports: [ZaloChannelAdapter, FacebookChannelAdapter],
})
export class SocialChannelsModule {}
