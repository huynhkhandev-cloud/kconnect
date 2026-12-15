export interface AppSettingEntity {
  id: string;
  key: string;
  value: unknown;
  updatedBy: string | null;
  createdAt: Date;
  updatedAt: Date;
}
