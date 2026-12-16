import { ChannelsModule } from '../channels';
import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { ContactsModule } from '../contacts';
import { RealtimeModule } from '../realtime';
import { TicketsModule } from '../tickets';
import { UsersModule } from '../users';
import { EmailDebounceService } from './application/email-debounce.service';
import { NotificationEventsListener } from './application/notification-events.listener';
import { NotificationsService } from './application/notifications.service';
import { NOTIFICATION_PREFERENCE_REPOSITORY } from './domain/notification-preference.repository';
import { NOTIFICATION_REPOSITORY } from './domain/notification.repository';
import { NotificationPreferenceMongoRepository } from './infrastructure/notification-preference.mongo-repository';
import {
  NotificationPreference,
  NotificationPreferenceSchema,
} from './infrastructure/notification-preference.schema';
import { NotificationMongoRepository } from './infrastructure/notification.mongo-repository';
import { Notification, NotificationSchema } from './infrastructure/notification.schema';
import { NotificationsController } from './presentation/notifications.controller';

@Module({
  imports: [
    UsersModule,
    TicketsModule,
    ContactsModule,
    ChannelsModule,
    RealtimeModule,
    MongooseModule.forFeature([
      { name: Notification.name, schema: NotificationSchema },
      { name: NotificationPreference.name, schema: NotificationPreferenceSchema },
    ]),
  ],
  controllers: [NotificationsController],
  providers: [
    NotificationMongoRepository,
    {
      provide: NOTIFICATION_REPOSITORY,
      useExisting: NotificationMongoRepository,
    },
    NotificationPreferenceMongoRepository,
    {
      provide: NOTIFICATION_PREFERENCE_REPOSITORY,
      useExisting: NotificationPreferenceMongoRepository,
    },
    EmailDebounceService,
    NotificationsService,
    NotificationEventsListener,
  ],
  exports: [
    NOTIFICATION_REPOSITORY,
    NOTIFICATION_PREFERENCE_REPOSITORY,
    NotificationsService,
    EmailDebounceService,
  ],
})
export class NotificationsModule {}
