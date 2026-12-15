import { Module } from '@nestjs/common';
import { ChannelsModule } from '../channels';
import { ContactsModule } from '../contacts';
import { TicketsModule } from '../tickets';
import { EmailChannelAdapter } from './application/email-channel.adapter';
import { EmailChannelController } from './presentation/email-channel.controller';

@Module({
  imports: [ChannelsModule, ContactsModule, TicketsModule],
  controllers: [EmailChannelController],
  providers: [EmailChannelAdapter],
  exports: [EmailChannelAdapter],
})
export class EmailChannelModule {}
