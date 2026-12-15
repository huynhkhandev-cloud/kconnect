import { Module } from '@nestjs/common';
import { ChannelsModule } from '../channels';
import { ContactsModule } from '../contacts';
import { FilesModule } from '../files';
import { SettingsModule } from '../settings';
import { TicketsModule } from '../tickets';
import { WidgetService } from './application/widget.service';
import { WidgetController } from './presentation/widget.controller';
import { WidgetSessionGuard } from './presentation/widget-session.guard';

@Module({
  imports: [ChannelsModule, ContactsModule, TicketsModule, FilesModule, SettingsModule],
  controllers: [WidgetController],
  providers: [WidgetService, WidgetSessionGuard],
  exports: [WidgetService, WidgetSessionGuard],
})
export class WidgetModule {}
