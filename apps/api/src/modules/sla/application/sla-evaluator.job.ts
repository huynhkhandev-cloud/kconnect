import { WorkspaceJobRunner } from '../../../common/jobs/workspace-job-runner.service';
import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { AppConfigService } from '../../../common/config/app-config.service';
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
  private intervalHandle: ReturnType<typeof setInterval> | null = null;

  constructor(
    private readonly jobs: WorkspaceJobRunner,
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
    const results = await this.jobs.run(JOB_NAME, LOCK_TTL_MS, () =>
      this.engine.evaluateDueTickets(now, BATCH_LIMIT),
    );
    return {
      skippedDueToLock: results.length === 0,
      scanned: results.reduce((sum, item) => sum + item.scanned, 0),
      saturated: results.some((item) => item.saturated),
      atRiskCount: results.reduce((sum, item) => sum + item.atRiskCount, 0),
      breachedCount: results.reduce((sum, item) => sum + item.breachedCount, 0),
    };
  }
}
