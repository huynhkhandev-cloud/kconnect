import { Injectable, Logger, type OnModuleInit, type OnModuleDestroy } from '@nestjs/common';
import { AppConfigService } from '../../../common/config/app-config.service';
import { WorkspaceJobRunner } from '../../../common/jobs/workspace-job-runner.service';
import { EmailChannelAdapter } from './email-channel.adapter';

@Injectable()
export class InboundEmailRetryJob implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(InboundEmailRetryJob.name);
  private timer?: NodeJS.Timeout;
  constructor(
    private readonly jobs: WorkspaceJobRunner,
    private readonly config: AppConfigService,
    private readonly adapter: EmailChannelAdapter,
  ) {}

  onModuleInit() {
    if (!this.config.get('ENABLE_SCHEDULED_JOBS') || this.config.isTest) return;
    this.timer = setInterval(() => {
      void this.runOnce().catch((err: unknown) =>
        this.logger.error({ err }, 'Inbound mail retry failed'),
      );
    }, 60000);
    this.timer.unref();
  }
  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  async runOnce(now = new Date()) {
    return this.jobs.run('inbound_email_retry', 120000, () => this.adapter.retryPending(now));
  }
}
