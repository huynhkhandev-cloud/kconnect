import { randomUUID } from 'node:crypto';
import { Inject, Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { AppConfigService } from '../../../common/config/app-config.service';
import { JOB_LOCK_PORT, type JobLockPort } from '../../../common/jobs/job-lock.port';
import { SlaEngineService } from './sla-engine.service';

const JOB_NAME = 'sla_evaluator';
const LOCK_TTL_MS = 55_000;
const SCHEDULE_INTERVAL_MS = 60_000;
const BATCH_LIMIT = 500;

export interface SlaEvaluatorReport {
  skippedDueToLock: boolean;
  scanned: number;
  saturated: boolean;
  atRiskCount: number;
  breachedCount: number;
}

@Injectable()
export class SlaEvaluatorJob implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(SlaEvaluatorJob.name);
  private readonly ownerId = `worker-${process.pid}-${randomUUID()}`;
  private intervalHandle: ReturnType<typeof setInterval> | null = null;

  constructor(
    @Inject(JOB_LOCK_PORT)
    private readonly jobLocks: JobLockPort,
    private readonly engine: SlaEngineService,
    private readonly config: AppConfigService,
  ) {}

  onModuleInit(): void {
    if (!this.config.get('ENABLE_SCHEDULED_JOBS') || this.config.get('NODE_ENV') === 'test') {
      return;
    }
    this.intervalHandle = setInterval(() => {
      void this.runOnce().catch((err: unknown) => {
        this.logger.error({ err }, 'SLA evaluator job failed');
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

  async runOnce(now = new Date()): Promise<SlaEvaluatorReport> {
    const acquired = await this.jobLocks.acquire(JOB_NAME, this.ownerId, LOCK_TTL_MS, now);
    if (!acquired) {
      return {
        skippedDueToLock: true,
        scanned: 0,
        saturated: false,
        atRiskCount: 0,
        breachedCount: 0,
      };
    }
    try {
      const result = await this.engine.evaluateDueTickets(now, BATCH_LIMIT);
      return { skippedDueToLock: false, ...result };
    } finally {
      await this.jobLocks.release(JOB_NAME, this.ownerId);
    }
  }
}
