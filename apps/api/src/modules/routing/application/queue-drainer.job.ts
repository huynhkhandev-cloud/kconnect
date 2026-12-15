import { randomUUID } from 'node:crypto';
import { Inject, Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { AppConfigService } from '../../../common/config/app-config.service';
import { JOB_LOCK_PORT, type JobLockPort } from '../../../common/jobs/job-lock.port';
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
  private readonly ownerId = `worker-${process.pid}-${randomUUID()}`;
  private intervalHandle: ReturnType<typeof setInterval> | null = null;

  constructor(
    @Inject(JOB_LOCK_PORT)
    private readonly jobLocks: JobLockPort,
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
    const acquired = await this.jobLocks.acquire(JOB_NAME, this.ownerId, LOCK_TTL_MS, now);
    if (!acquired) {
      return { skippedDueToLock: true, assignedCount: 0, fallbackCount: 0 };
    }
    try {
      const result = await this.orchestrator.drainAllQueues(now);
      return {
        skippedDueToLock: false,
        assignedCount: result.assignedCount,
        fallbackCount: result.fallbackCount,
      };
    } finally {
      await this.jobLocks.release(JOB_NAME, this.ownerId);
    }
  }
}
