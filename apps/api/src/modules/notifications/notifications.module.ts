import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { ContactsModule } from '../contacts';
import { RealtimeModule } from '../realtime';
import { TicketsModule } from '../tickets';
import { UsersModule } from '../users';
import { EmailDebounceService } from './application/email-debounce.service';
import { NotificationEventsListener } from './application/notification-events.listener';
import { NotificationsService } from './application/notifications.service';
import { NOTIFICATION_REPOSITORY } from './domain/notification.repository';
import { NotificationMongoRepository } from './infrastructure/notification.mongo-repository';
import { Notification, NotificationSchema } from './infrastructure/notification.schema';
import { NotificationsController } from './presentation/notifications.controller';

@Module({
  imports: [
    UsersModule,
    TicketsModule,
    ContactsModule,
    RealtimeModule,
    MongooseModule.forFeature([{ name: Notification.name, schema: NotificationSchema }]),
  ],
  controllers: [NotificationsController],
  providers: [
    NotificationMongoRepository,
    {
      provide: NOTIFICATION_REPOSITORY,
      useExisting: NotificationMongoRepository,
    },
    EmailDebounceService,
    NotificationsService,
    NotificationEventsListener,
  ],
  exports: [NOTIFICATION_REPOSITORY, NotificationsService, EmailDebounceService],
})
export class NotificationsModule {}
