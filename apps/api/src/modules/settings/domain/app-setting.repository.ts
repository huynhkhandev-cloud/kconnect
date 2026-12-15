import type { AppSettingEntity } from './app-setting.entity';

export const APP_SETTINGS_REPOSITORY = Symbol('APP_SETTINGS_REPOSITORY');

export interface AppSettingsRepository {
  findAll(): Promise<AppSettingEntity[]>;
  findByKey(key: string): Promise<AppSettingEntity | null>;
  upsert(key: string, value: unknown, updatedBy: string | null): Promise<AppSettingEntity>;
}
