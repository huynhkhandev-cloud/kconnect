import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { TeamsModule } from '../teams';
import { UsersModule } from '../users';
import { BusinessHoursService } from './application/business-hours.service';
import { CannedResponsesService } from './application/canned-responses.service';
import { ChannelAvailabilityService } from './application/channel-availability.service';
import { BUSINESS_HOURS_REPOSITORY } from './domain/business-hours.repository';
import { CANNED_RESPONSE_REPOSITORY } from './domain/canned-response.repository';
import { BusinessHoursMongoRepository } from './infrastructure/business-hours.mongo-repository';
import { BusinessHours, BusinessHoursSchema } from './infrastructure/business-hours.schema';
import { CannedResponseMongoRepository } from './infrastructure/canned-response.mongo-repository';
import { CannedResponse, CannedResponseSchema } from './infrastructure/canned-response.schema';
import { BusinessHoursController } from './presentation/business-hours.controller';
import { CannedResponsesController } from './presentation/canned-responses.controller';

@Module({
  imports: [
    TeamsModule,
    UsersModule,
    MongooseModule.forFeature([
      { name: CannedResponse.name, schema: CannedResponseSchema },
      { name: BusinessHours.name, schema: BusinessHoursSchema },
    ]),
  ],
  controllers: [CannedResponsesController, BusinessHoursController],
  providers: [
    CannedResponseMongoRepository,
    {
      provide: CANNED_RESPONSE_REPOSITORY,
      useExisting: CannedResponseMongoRepository,
    },
    BusinessHoursMongoRepository,
    {
      provide: BUSINESS_HOURS_REPOSITORY,
      useExisting: BusinessHoursMongoRepository,
    },
    CannedResponsesService,
    BusinessHoursService,
    ChannelAvailabilityService,
  ],
  exports: [
    CANNED_RESPONSE_REPOSITORY,
    BUSINESS_HOURS_REPOSITORY,
    CannedResponsesService,
    BusinessHoursService,
    ChannelAvailabilityService,
  ],
})
export class SettingsModule {}
