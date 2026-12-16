import type {
  PlatformPolicy,
  PlatformPolicyPort,
} from '../../../common/config/platform-policy.port';

export interface Announcement {
  id: string;
  version: number;
  message: string;
  plan_codes: string[];
  statuses: string[];
  starts_at: Date;
  ends_at: Date;
}

export const SETTINGS_REPOSITORY = Symbol('SETTINGS_REPOSITORY');

export interface SettingsRepository extends PlatformPolicyPort {
  savePolicy(value: PlatformPolicy): Promise<void>;
  announcements(now?: Date): Promise<Announcement[]>;
  findAnnouncement(id: string): Promise<Announcement | null>;
  saveAnnouncement(value: Announcement): Promise<void>;
  deleteAnnouncement(id: string, version: number): Promise<void>;
}
