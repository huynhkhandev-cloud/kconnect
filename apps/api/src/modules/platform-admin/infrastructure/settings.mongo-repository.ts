import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { trusted, type Model } from 'mongoose';
import { AppConfigService } from '../../../common/config/app-config.service';
import { policySchema, type PlatformPolicy } from '../../../common/config/platform-policy.port';
import { AppError } from '../../../common/errors/app-error.util';
import type { Announcement, SettingsRepository } from '../domain/settings.repository';

type StoredPolicy = { _id: string; version: number; value: Omit<PlatformPolicy, 'version'> };
type StoredNotice = Omit<Announcement, 'id'> & { _id: string };

function present({ _id, ...data }: StoredNotice): Announcement {
  return { id: _id, ...data };
}

@Injectable()
export class SettingsMongoRepository implements SettingsRepository {
  constructor(
    @InjectModel('PlatformPolicy') private readonly policies: Model<StoredPolicy>,
    @InjectModel('PlatformAnnouncement') private readonly notices: Model<StoredNotice>,
    private readonly config: AppConfigService,
  ) {}

  async policy(): Promise<PlatformPolicy> {
    const saved = await this.policies.findById('runtime').lean().exec();
    if (saved) return { ...policySchema.parse(saved.value), version: saved.version };
    return {
      version: 0,
      signup_mode: this.config.get('SIGNUP_MODE'),
      feature_signup: this.config.get('FEATURE_SIGNUP'),
      feature_sepay_checkout: this.config.get('SEPAY_ENABLED'),
      feature_email_channel: this.config.get('FEATURE_EMAIL_CHANNEL'),
      max_free_workspaces_per_user: this.config.get('MAX_FREE_WORKSPACES_PER_USER'),
      reserved_slugs: [],
      block_disposable_email: true,
      grace_days: this.config.get('BILLING_GRACE_DAYS'),
      renewal_lead_days: this.config.get('BILLING_RENEWAL_LEAD_DAYS'),
      default_signup_plan: 'free',
      trial_plan_code: null,
      trial_days: null,
      vat_mode: 'inclusive',
      vat_rate: 0,
      support_email: null,
      receiving_account_name: null,
      maintenance_mode: false,
      maintenance_read_only: false,
      maintenance_message: 'KConnect is undergoing maintenance.',
    };
  }

  async savePolicy({ version, ...value }: PlatformPolicy) {
    if (version === 1) {
      await this.policies.create({ _id: 'runtime', version, value });
      return;
    }
    const result = await this.policies.updateOne(
      { _id: 'runtime', version: version - 1 },
      { $set: { version, value } },
    );
    if (!result.modifiedCount) throw new AppError('version_conflict', 'Settings have changed');
  }

  async announcements(now?: Date): Promise<Announcement[]> {
    const filter = now ? { starts_at: trusted({ $lte: now }), ends_at: trusted({ $gt: now }) } : {};
    const docs = await this.notices.find(filter).sort({ starts_at: -1 }).lean().exec();
    return docs.map(present);
  }

  async findAnnouncement(id: string) {
    const doc = await this.notices.findById(id).lean().exec();
    return doc ? present(doc) : null;
  }

  async saveAnnouncement({ id, ...data }: Announcement) {
    if (data.version === 1) {
      await this.notices.create({ _id: id, ...data });
      return;
    }
    const result = await this.notices.updateOne(
      { _id: id, version: data.version - 1 },
      { $set: data },
    );
    if (!result.modifiedCount) throw new AppError('version_conflict', 'Announcement has changed');
  }

  async deleteAnnouncement(id: string, version: number) {
    const result = await this.notices.deleteOne({ _id: id, version });
    if (!result.deletedCount) throw new AppError('version_conflict', 'Announcement has changed');
  }
}
