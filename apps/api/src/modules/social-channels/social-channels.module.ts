import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { BillingModule } from '../billing';
import { ChannelsModule } from '../channels';
import { ContactsModule } from '../contacts';
import { TicketsModule } from '../tickets';
import { FacebookChannelAdapter } from './application/facebook-channel.adapter';
import { SocialAccountsService } from './application/social-accounts.service';
import { ZaloChannelAdapter } from './application/zalo-channel.adapter';
import {
  CHANNEL_ACCOUNT_REPOSITORY,
  CHANNEL_IDENTITY_REPOSITORY,
  OUTBOUND_DELIVERY_REPOSITORY,
} from './domain/social-channel.repository';
import { FACEBOOK_HTTP_CLIENT, ZALO_HTTP_CLIENT } from './domain/social-http.port';
import { ChannelAccountMongoRepository } from './infrastructure/persistence/channel-account.mongo-repository';
import { ChannelIdentityMongoRepository } from './infrastructure/persistence/channel-identity.mongo-repository';
import { OutboundDeliveryMongoRepository } from './infrastructure/persistence/outbound-delivery.mongo-repository';
import {
  ChannelAccountSchema,
  ChannelAccountSchemaModel,
} from './infrastructure/schemas/channel-account.schema';
import {
  ChannelIdentitySchema,
  ChannelIdentitySchemaModel,
} from './infrastructure/schemas/channel-identity.schema';
import {
  OutboundDeliverySchema,
  OutboundDeliverySchemaModel,
} from './infrastructure/schemas/outbound-delivery.schema';
import {
  DefaultFacebookHttpAdapter,
  DefaultZaloHttpAdapter,
} from './infrastructure/social-http.adapter';
import { SocialAccountsController } from './presentation/social-accounts.controller';
import { SocialChannelsController } from './presentation/social-channels.controller';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: ChannelAccountSchemaModel.name, schema: ChannelAccountSchema },
      { name: ChannelIdentitySchemaModel.name, schema: ChannelIdentitySchema },
      { name: OutboundDeliverySchemaModel.name, schema: OutboundDeliverySchema },
    ]),
    BillingModule,
    ChannelsModule,
    ContactsModule,
    TicketsModule,
  ],
  controllers: [SocialChannelsController, SocialAccountsController],
  providers: [
    ZaloChannelAdapter,
    FacebookChannelAdapter,
    SocialAccountsService,
    { provide: CHANNEL_ACCOUNT_REPOSITORY, useClass: ChannelAccountMongoRepository },
    { provide: CHANNEL_IDENTITY_REPOSITORY, useClass: ChannelIdentityMongoRepository },
    { provide: OUTBOUND_DELIVERY_REPOSITORY, useClass: OutboundDeliveryMongoRepository },
    { provide: ZALO_HTTP_CLIENT, useClass: DefaultZaloHttpAdapter },
    { provide: FACEBOOK_HTTP_CLIENT, useClass: DefaultFacebookHttpAdapter },
  ],
  exports: [
    ZaloChannelAdapter,
    FacebookChannelAdapter,
    SocialAccountsService,
    CHANNEL_ACCOUNT_REPOSITORY,
    CHANNEL_IDENTITY_REPOSITORY,
    OUTBOUND_DELIVERY_REPOSITORY,
  ],
})
export class SocialChannelsModule {}
