import { WorkspaceJobRunner } from '../../common/jobs/workspace-job-runner.service';
import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { AppConfigService } from '../../common/config/app-config.service';
import { OutboxService } from './outbox.service';

const RELAY_INTERVAL_MS = 5_000;
const LOCK_TTL_MS = 10_000;

@Injectable()
export class OutboxRelayJob implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(OutboxRelayJob.name);
  private timer: NodeJS.Timeout | null = null;

  constructor(
    private readonly config: AppConfigService,
    private readonly outboxService: OutboxService,
    private readonly jobs: WorkspaceJobRunner,
  ) {}

  onModuleInit(): void {
    if (!this.config.get('ENABLE_SCHEDULED_JOBS')) {
      return;
    }
    this.timer = setInterval(() => {
      void this.runOnce();
    }, RELAY_INTERVAL_MS);
    this.timer.unref();
  }

  onModuleDestroy(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  async runOnce(now: Date = new Date()): Promise<{ published: number; failed: number }> {
    try {
      const reports = await this.jobs.run('domain_event_outbox_relay', LOCK_TTL_MS, () =>
        this.outboxService.relayPendingBatch(now),
      );
      return {
        published: reports.reduce((sum, r) => sum + r.published, 0),
        failed: reports.reduce((sum, r) => sum + r.failed, 0),
      };
    } catch (err) {
      this.logger.error({ err }, 'Outbox relay poll failed');
      return { published: 0, failed: 0 };
    }
  }
}
