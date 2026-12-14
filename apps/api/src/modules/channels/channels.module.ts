import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { ChannelsService } from './application/channels.service';
import { CHANNEL_REPOSITORY } from './domain/channel.repository';
import { ChannelMongoRepository } from './infrastructure/channel.mongo-repository';
import { ChannelDocument, ChannelSchema } from './infrastructure/schemas/channel.schema';
import { ChannelsController } from './presentation/channels.controller';

@Module({
  imports: [MongooseModule.forFeature([{ name: ChannelDocument.name, schema: ChannelSchema }])],
  controllers: [ChannelsController],
  providers: [
    ChannelMongoRepository,
    {
      provide: CHANNEL_REPOSITORY,
      useExisting: ChannelMongoRepository,
    },
    ChannelsService,
  ],
  exports: [CHANNEL_REPOSITORY, ChannelsService],
})
export class ChannelsModule {}
