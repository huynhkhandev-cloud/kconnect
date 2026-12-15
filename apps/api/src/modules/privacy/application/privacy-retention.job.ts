import { randomUUID } from 'node:crypto';
import {
  Inject,
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
  Optional,
} from '@nestjs/common';
import type { RetentionRunResult } from '@kconnect/shared';
import { AppConfigService } from '../../../common/config/app-config.service';
import { JOB_LOCK_PORT, type JobLockPort } from '../../../common/jobs/job-lock.port';
import { PrivacyService } from './privacy.service';

const JOB_NAME = 'job:privacy_retention';
const DAILY_INTERVAL_MS = 24 * 60 * 60 * 1000;
const LOCK_TTL_MS = 10 * 60 * 1000;

@Injectable()
export class PrivacyRetentionJob implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(PrivacyRetentionJob.name);
  private readonly ownerId = `privacy-retention-${randomUUID()}`;
  private timer: NodeJS.Timeout | null = null;

  constructor(
    private readonly privacyService: PrivacyService,
    private readonly config: AppConfigService,
    @Optional()
    @Inject(JOB_LOCK_PORT)
    private readonly jobLock?: JobLockPort,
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
    if (this.jobLock) {
      const acquired = await this.jobLock.acquire(JOB_NAME, this.ownerId, LOCK_TTL_MS);
      if (!acquired) {
        return null;
      }
    }

    try {
      return await this.privacyService.runRetentionSweep(now);
    } finally {
      if (this.jobLock) {
        await this.jobLock.release(JOB_NAME, this.ownerId).catch(() => undefined);
      }
    }
  }
}
