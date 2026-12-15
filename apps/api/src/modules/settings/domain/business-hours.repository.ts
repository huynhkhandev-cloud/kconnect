import type { BusinessHoursDaySchedule, BusinessHoursHoliday } from '@kconnect/shared';
import type { BusinessHoursEntity } from './business-hours.entity';

export const BUSINESS_HOURS_REPOSITORY = Symbol('BUSINESS_HOURS_REPOSITORY');

export interface CreateBusinessHoursInput {
  name: string;
  timeZone: string;
  weeklySchedule: BusinessHoursDaySchedule[];
  holidays: BusinessHoursHoliday[];
  isDefault: boolean;
}

export interface UpdateBusinessHoursInput {
  name?: string;
  timeZone?: string;
  weeklySchedule?: BusinessHoursDaySchedule[];
  holidays?: BusinessHoursHoliday[];
  isDefault?: boolean;
}

export interface BusinessHoursRepository {
  create(input: CreateBusinessHoursInput): Promise<BusinessHoursEntity>;
  findById(id: string): Promise<BusinessHoursEntity | null>;
  findDefault(): Promise<BusinessHoursEntity | null>;
  listAll(): Promise<BusinessHoursEntity[]>;
  update(id: string, patch: UpdateBusinessHoursInput): Promise<BusinessHoursEntity | null>;
  clearDefaultExcept(id: string): Promise<void>;
  delete(id: string): Promise<boolean>;
}
