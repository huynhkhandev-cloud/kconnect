import { WorkspaceJobRunner } from '../../../common/jobs/workspace-job-runner.service';
import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { AppConfigService } from '../../../common/config/app-config.service';
import { OutboundWebhooksService } from './outbound-webhooks.service';

const RETRY_POLL_INTERVAL_MS = 30_000;
const LOCK_TTL_MS = 25_000;

@Injectable()
export class WebhookRetryJob implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(WebhookRetryJob.name);
  private timer: NodeJS.Timeout | null = null;

  constructor(
    private readonly config: AppConfigService,
    private readonly webhooksService: OutboundWebhooksService,
    private readonly jobs: WorkspaceJobRunner,
  ) {}

  onModuleInit(): void {
    if (!this.config.get('ENABLE_SCHEDULED_JOBS')) {
      return;
    }
    this.timer = setInterval(() => {
      void this.runOnce().catch((err: unknown) =>
        this.logger.error({ err }, 'Scheduled job failed'),
      );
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
    const results = await this.jobs.run('webhook_retry_poll', LOCK_TTL_MS, () =>
      this.webhooksService.processDueRetries(now),
    );
    return results.reduce((sum, value) => sum + value, 0);
  }
}
