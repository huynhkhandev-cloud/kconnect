import { MongooseModule } from '@nestjs/mongoose';
import { InboundEmailRetryJob } from './application/inbound-email-retry.job';
import { INBOUND_EMAIL_QUEUE } from './domain/inbound-email-queue.repository';
import { InboundEmailQueueMongoRepository } from './infrastructure/inbound-email-queue.mongo-repository';
import { InboundEmail, InboundEmailSchema } from './infrastructure/inbound-email-queue.schema';
import { Module } from '@nestjs/common';
import { ChannelsModule } from '../channels';
import { ContactsModule } from '../contacts';
import { TicketsModule } from '../tickets';
import { EmailChannelAdapter } from './application/email-channel.adapter';
import { EmailChannelController } from './presentation/email-channel.controller';

@Module({
  imports: [
    MongooseModule.forFeature([{ name: InboundEmail.name, schema: InboundEmailSchema }]),
    ChannelsModule,
    ContactsModule,
    TicketsModule,
  ],
  controllers: [EmailChannelController],
  providers: [
    EmailChannelAdapter,
    InboundEmailRetryJob,
    { provide: INBOUND_EMAIL_QUEUE, useClass: InboundEmailQueueMongoRepository },
  ],
  exports: [EmailChannelAdapter],
})
export class EmailChannelModule {}
