import { randomBytes } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import type { PlatformPolicy } from '../../../common/config/platform-policy.port';
import { AppError } from '../../../common/errors/app-error.util';
import {
  BILLING_CATALOG_REPOSITORY,
  EntitlementService,
  type BillingCatalogRepository,
} from '../../billing';
import {
  PLATFORM_REPOSITORY,
  type AdminActor,
  type PlatformRepository,
} from '../domain/platform.repository';
import {
  SETTINGS_REPOSITORY,
  type SettingsRepository,
  type Announcement,
} from '../domain/settings.repository';

interface AnnouncementInput {
  message: string;
  plan_codes: string[];
  statuses: string[];
  starts_at: string;
  ends_at: string;
  reason: string;
  version?: number;
}

@Injectable()
export class SettingsService {
  constructor(
    @Inject(SETTINGS_REPOSITORY) private readonly settings: SettingsRepository,
    @Inject(PLATFORM_REPOSITORY) private readonly store: PlatformRepository,
    @Inject(BILLING_CATALOG_REPOSITORY) private readonly catalog: BillingCatalogRepository,
    private readonly entitlements: EntitlementService,
  ) {}

  policy() {
    return this.settings.policy();
  }

  updatePolicy(
    actor: AdminActor,
    input: { version: number; changes: Partial<Omit<PlatformPolicy, 'version'>>; reason: string },
  ) {
    return this.store.execute(
      {
        actor,
        action: 'platform_settings.update',
        targetId: 'runtime',
        input,
        reason: input.reason,
      },
      async () => {
        const before = await this.settings.policy();
        if (before.version !== input.version)
          throw new AppError('version_conflict', 'Settings have changed');
        if (input.changes.trial_plan_code) {
          const plan = await this.catalog.findPlanByCode(input.changes.trial_plan_code);
          if (
            !plan ||
            plan.status !== 'active' ||
            plan.isDefaultPlan ||
            plan.visibility !== 'public'
          ) {
            throw new AppError('validation_failed', 'Trial requires an active public paid plan');
          }
        }
        const after = { ...before, ...input.changes, version: before.version + 1 };
        await this.settings.savePolicy(after);
        return { before, after };
      },
    );
  }

  announcements() {
    return this.settings.announcements();
  }

  private async currentAnnouncement(id: string, version: number | undefined) {
    const notice = await this.settings.findAnnouncement(id);
    if (!notice) throw new AppError('not_found', 'Announcement not found');
    if (notice.version !== version)
      throw new AppError('version_conflict', 'Announcement has changed');
    return notice;
  }

  saveAnnouncement(actor: AdminActor, input: AnnouncementInput, id?: string) {
    const action = id ? 'announcements.update' : 'announcements.create';
    return this.store.execute(
      { actor, action, targetId: id ?? 'new', input, reason: input.reason },
      async () => {
        const before = id ? await this.currentAnnouncement(id, input.version) : null;
        const after: Announcement = {
          id: id ?? randomBytes(12).toString('hex'),
          version: (before?.version ?? 0) + 1,
          message: input.message,
          plan_codes: input.plan_codes,
          statuses: input.statuses,
          starts_at: new Date(input.starts_at),
          ends_at: new Date(input.ends_at),
        };
        if (after.starts_at >= after.ends_at)
          throw new AppError('validation_failed', 'End must be later than start');
        await this.settings.saveAnnouncement(after);
        return { before, after: { ...after } };
      },
    );
  }

  deleteAnnouncement(actor: AdminActor, id: string, input: { version: number; reason: string }) {
    return this.store.execute(
      { actor, action: 'announcements.delete', targetId: id, input, reason: input.reason },
      async () => {
        const before = await this.currentAnnouncement(id, input.version);
        await this.settings.deleteAnnouncement(id, input.version);
        return { before, after: { id, deleted: true } };
      },
    );
  }

  async notices() {
    const [policy, active] = await Promise.all([
      this.settings.policy(),
      this.settings.announcements(new Date()),
    ]);
    const subscription = active.length ? await this.entitlements.get() : null;
    return {
      maintenance: policy.maintenance_mode
        ? {
            message: policy.maintenance_message,
            read_only: policy.maintenance_read_only,
            support_email: policy.support_email,
          }
        : null,
      announcements: active
        .filter(
          ({ plan_codes, statuses }) =>
            subscription &&
            (!plan_codes.length || plan_codes.includes(subscription.planCode)) &&
            (!statuses.length || statuses.includes(subscription.subscriptionStatus)),
        )
        .map(({ id, message, ends_at }) => ({ id, message, ends_at })),
    };
  }
}
