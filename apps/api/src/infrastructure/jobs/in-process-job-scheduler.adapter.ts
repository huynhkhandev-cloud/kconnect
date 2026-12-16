import { TenantContext } from '../../common/tenancy/tenant-context.util';
import { WorkspaceJobRunner } from '../../common/jobs/workspace-job-runner.service';
import { randomUUID } from 'node:crypto';
import { Inject, Injectable, Logger, OnModuleDestroy, Optional } from '@nestjs/common';
import { JOB_LOCK_PORT, type JobLockPort } from '../../common/jobs/job-lock.port';
import type {
  EnqueueJobOptions,
  JobProcessor,
  JobSchedulerPort,
} from '../../common/jobs/job-scheduler.port';

@Injectable()
export class InProcessJobSchedulerAdapter implements JobSchedulerPort, OnModuleDestroy {
  private readonly logger = new Logger(InProcessJobSchedulerAdapter.name);
  private readonly timers: NodeJS.Timeout[] = [];
  private readonly workers = new Map<string, JobProcessor<Record<string, unknown>>>();
  private readonly seenJobIds = new Set<string>();

  constructor(
    @Optional()
    @Inject(JOB_LOCK_PORT)
    private readonly jobLock?: JobLockPort,
    @Optional() private readonly jobs?: WorkspaceJobRunner,
  ) {}

  getDriverName(): 'in_process' {
    return 'in_process';
  }

  scheduleRecurring(jobName: string, intervalMs: number, handler: () => Promise<void>): void {
    const timer = setInterval(() => {
      void this.runLocked(jobName, Math.max(5_000, intervalMs - 1_000), handler);
    }, intervalMs);
    timer.unref();
    this.timers.push(timer);
  }

  registerWorker<TPayload = Record<string, unknown>>(
    queueName: string,
    processor: JobProcessor<TPayload>,
  ): void {
    this.workers.set(queueName, processor as JobProcessor<Record<string, unknown>>);
  }

  async enqueueOnce<TPayload = Record<string, unknown>>(
    queueName: string,
    jobId: string,
    payload: TPayload,
    options?: EnqueueJobOptions,
  ): Promise<{ enqueued: boolean; jobId: string }> {
    const dedupeKey = `${TenantContext.get()?.workspaceId ?? 'legacy'}:${queueName}:${jobId}`;
    if (this.seenJobIds.has(dedupeKey)) {
      return { enqueued: false, jobId };
    }
    this.seenJobIds.add(dedupeKey);

    const processor = this.workers.get(queueName);
    if (!processor) {
      return { enqueued: true, jobId };
    }

    const run = async () => {
      const maxAttempts = Math.max(1, options?.attempts ?? 1);
      for (let attempt = 1; attempt <= maxAttempts; attempt++) {
        try {
          await processor({
            id: jobId,
            queue: queueName,
            payload: payload as Record<string, unknown>,
            attempt,
          });
          return;
        } catch (err) {
          if (attempt >= maxAttempts) {
            this.logger.error({ err, queueName, jobId, attempt }, 'In-process job failed');
            return;
          }
          const delay = (options?.backoffMs ?? 50) * Math.pow(2, attempt - 1);
          await new Promise((resolve) => setTimeout(resolve, delay));
        }
      }
    };

    if (options?.delayMs && options.delayMs > 0) {
      const t = setTimeout(() => {
        void run();
      }, options.delayMs);
      t.unref();
      this.timers.push(t);
    } else {
      await run();
    }

    return { enqueued: true, jobId };
  }

  async close(): Promise<void> {
    while (this.timers.length > 0) {
      const t = this.timers.pop();
      if (t) clearInterval(t);
    }
    return Promise.resolve();
  }

  async onModuleDestroy(): Promise<void> {
    await this.close();
  }

  private async runLocked(
    jobName: string,
    ttlMs: number,
    handler: () => Promise<void>,
  ): Promise<void> {
    if (this.jobs) {
      try {
        await this.jobs.run(jobName, ttlMs, handler);
      } catch (err) {
        this.logger.error({ err, jobName }, 'Recurring scheduled job failed');
      }
      return;
    }
    const ownerId = randomUUID();
    if (this.jobLock) {
      const acquired = await this.jobLock.acquire(jobName, ownerId, ttlMs);
      if (!acquired) return;
    }
    try {
      await handler();
    } catch (err) {
      this.logger.error({ err, jobName }, 'Recurring scheduled job failed');
    } finally {
      if (this.jobLock) {
        await this.jobLock.release(jobName, ownerId);
      }
    }
  }
}
