import { WorkspaceJobRunner } from '../../../common/jobs/workspace-job-runner.service';
import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import type { RetentionRunResult } from '@kconnect/shared';
import { AppConfigService } from '../../../common/config/app-config.service';
import { PrivacyService } from './privacy.service';

const JOB_NAME = 'job:privacy_retention';
const DAILY_INTERVAL_MS = 24 * 60 * 60 * 1000;
const LOCK_TTL_MS = 10 * 60 * 1000;

@Injectable()
export class PrivacyRetentionJob implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(PrivacyRetentionJob.name);
  private timer: NodeJS.Timeout | null = null;

  constructor(
    private readonly privacyService: PrivacyService,
    private readonly config: AppConfigService,
    private readonly jobs: WorkspaceJobRunner,
  ) {}

  onModuleInit(): void {
    if (!this.config.get('ENABLE_SCHEDULED_JOBS')) {
      return;
    }
    this.timer = setInterval(() => {
      void this.runOnce().catch((err: unknown) => {
        this.logger.error({ err }, 'Scheduled privacy retention sweep failed');
      });
    }, DAILY_INTERVAL_MS);
    this.timer.unref();
  }

  onModuleDestroy(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  async runOnce(now = new Date()): Promise<RetentionRunResult | null> {
    const reports = await this.jobs.run(JOB_NAME, LOCK_TTL_MS, () =>
      this.privacyService.runRetentionSweep(now),
    );
    if (!reports.length) return null;
    return reports.reduce((total, item) => ({
      ran_at: item.ran_at,
      tickets_redacted: total.tickets_redacted + item.tickets_redacted,
      messages_redacted: total.messages_redacted + item.messages_redacted,
      attachments_removed: total.attachments_removed + item.attachments_removed,
      anonymous_contacts_purged: total.anonymous_contacts_purged + item.anonymous_contacts_purged,
      notifications_purged: total.notifications_purged + item.notifications_purged,
      automation_runs_purged: total.automation_runs_purged + item.automation_runs_purged,
    }));
  }
}
