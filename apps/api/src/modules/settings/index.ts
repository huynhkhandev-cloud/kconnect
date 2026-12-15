export { SettingsModule } from './settings.module';
export { CannedResponsesService } from './application/canned-responses.service';
export { BusinessHoursService } from './application/business-hours.service';
export {
  ChannelAvailabilityService,
  type ChannelAvailabilitySnapshot,
} from './application/channel-availability.service';
export {
  CANNED_RESPONSE_REPOSITORY,
  type CannedResponseRepository,
} from './domain/canned-response.repository';
export {
  BUSINESS_HOURS_REPOSITORY,
  type BusinessHoursRepository,
} from './domain/business-hours.repository';
export { isOpenAt, type BusinessHoursScheduleSnapshot } from './domain/business-hours.util';
export type { CannedResponseEntity } from './domain/canned-response.entity';
export type { BusinessHoursEntity } from './domain/business-hours.entity';
