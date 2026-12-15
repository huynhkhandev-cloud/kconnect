import { randomUUID } from 'node:crypto';
import {
  Inject,
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
  Optional,
} from '@nestjs/common';
import { AppConfigService } from '../../../common/config/app-config.service';
import { JOB_LOCK_PORT, type JobLockPort } from '../../../common/jobs/job-lock.port';
import { OutboundWebhooksService } from './outbound-webhooks.service';

const RETRY_POLL_INTERVAL_MS = 30_000;
const LOCK_TTL_MS = 25_000;

@Injectable()
export class WebhookRetryJob implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(WebhookRetryJob.name);
  private readonly ownerId = `webhook-retry-${randomUUID()}`;
  private timer: NodeJS.Timeout | null = null;

  constructor(
    private readonly config: AppConfigService,
    private readonly webhooksService: OutboundWebhooksService,
    @Optional()
    @Inject(JOB_LOCK_PORT)
    private readonly jobLock?: JobLockPort,
  ) {}

  onModuleInit(): void {
    if (!this.config.get('ENABLE_SCHEDULED_JOBS')) {
      return;
    }
    this.timer = setInterval(() => {
      void this.runOnce();
    }, RETRY_POLL_INTERVAL_MS);
    this.timer.unref();
  }

  onModuleDestroy(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  async runOnce(now: Date = new Date()): Promise<number> {
    if (this.jobLock) {
      const acquired = await this.jobLock.acquire(
        'webhook_retry_poll',
        this.ownerId,
        LOCK_TTL_MS,
        now,
      );
      if (!acquired) return 0;
    }
    try {
      return await this.webhooksService.processDueRetries(now);
    } catch (err) {
      this.logger.error({ err }, 'Webhook retry poll failed');
      return 0;
    } finally {
      if (this.jobLock) {
        await this.jobLock.release('webhook_retry_poll', this.ownerId);
      }
    }
  }
}
