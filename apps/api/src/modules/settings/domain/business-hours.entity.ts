import type { BusinessHoursDaySchedule, BusinessHoursHoliday } from '@kconnect/shared';

export interface BusinessHoursEntity {
  id: string;
  name: string;
  timeZone: string;
  weeklySchedule: BusinessHoursDaySchedule[];
  holidays: BusinessHoursHoliday[];
  isDefault: boolean;
  createdAt: Date;
  updatedAt: Date;
}
