import { WorkspaceJobRunner } from '../../../common/jobs/workspace-job-runner.service';
import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { AppConfigService } from '../../../common/config/app-config.service';
import { RoutingOrchestratorService } from './routing-orchestrator.service';

const JOB_NAME = 'routing_queue_drainer';
const LOCK_TTL_MS = 30_000;
const SCHEDULE_INTERVAL_MS = 15_000;

export interface QueueDrainReport {
  skippedDueToLock: boolean;
  assignedCount: number;
  fallbackCount: number;
}

@Injectable()
export class QueueDrainerJob implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(QueueDrainerJob.name);
  private intervalHandle: ReturnType<typeof setInterval> | null = null;

  constructor(
    private readonly jobs: WorkspaceJobRunner,
    private readonly orchestrator: RoutingOrchestratorService,
    private readonly config: AppConfigService,
  ) {}

  onModuleInit(): void {
    if (!this.config.get('ENABLE_SCHEDULED_JOBS') || this.config.get('NODE_ENV') === 'test') {
      return;
    }
    this.intervalHandle = setInterval(() => {
      void this.runOnce().catch((err: unknown) => {
        this.logger.error({ err }, 'Queue drainer job failed');
      });
    }, SCHEDULE_INTERVAL_MS);
    this.intervalHandle.unref?.();
  }

  onModuleDestroy(): void {
    if (this.intervalHandle) {
      clearInterval(this.intervalHandle);
      this.intervalHandle = null;
    }
  }

  async runOnce(now = new Date()): Promise<QueueDrainReport> {
    const results = await this.jobs.run(JOB_NAME, LOCK_TTL_MS, () =>
      this.orchestrator.drainAllQueues(now),
    );
    return {
      skippedDueToLock: results.length === 0,
      assignedCount: results.reduce((sum, item) => sum + item.assignedCount, 0),
      fallbackCount: results.reduce((sum, item) => sum + item.fallbackCount, 0),
    };
  }
}
