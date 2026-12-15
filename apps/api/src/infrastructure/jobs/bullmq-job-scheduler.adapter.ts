import { Logger } from '@nestjs/common';
import type {
  EnqueueJobOptions,
  JobProcessor,
  JobSchedulerPort,
} from '../../common/jobs/job-scheduler.port';

export interface BullMqQueueLike {
  add(
    name: string,
    data: unknown,
    opts?: {
      jobId?: string;
      delay?: number;
      attempts?: number;
      backoff?: { type: 'exponential'; delay: number };
      repeat?: { every: number };
      removeOnComplete?: boolean;
    },
  ): Promise<unknown>;
  close(): Promise<void>;
}

export interface BullMqWorkerLike {
  close(): Promise<void>;
}

export interface BullMqDriverBindings {
  createQueue(queueName: string, prefix: string): BullMqQueueLike;
  createWorker(
    queueName: string,
    prefix: string,
    handler: (job: { id?: string; data: unknown; attemptsMade?: number }) => Promise<void>,
  ): BullMqWorkerLike;
}

/**
 * BullMQ implementation of `JobSchedulerPort` for horizontal scale-out (T4.9.2).
 * Uses environment-scoped Redis key prefix and expects Redis `maxmemory-policy noeviction`.
 */
export class BullMqJobSchedulerAdapter implements JobSchedulerPort {
  private readonly logger = new Logger(BullMqJobSchedulerAdapter.name);
  private readonly queues = new Map<string, BullMqQueueLike>();
  private readonly workers = new Map<string, BullMqWorkerLike>();

  constructor(
    private readonly keyPrefix: string,
    private readonly bindings: BullMqDriverBindings,
  ) {}

  getDriverName(): 'bullmq' {
    return 'bullmq';
  }

  scheduleRecurring(jobName: string, intervalMs: number, handler: () => Promise<void>): void {
    const queue = this.getOrCreateQueue(`recurring_${jobName}`);
    this.registerWorker(`recurring_${jobName}`, async () => {
      await handler();
    });
    void queue
      .add(
        jobName,
        { recurring: true },
        {
          jobId: `repeat:${jobName}`,
          repeat: { every: intervalMs },
          removeOnComplete: true,
        },
      )
      .catch((err: unknown) => {
        this.logger.error({ err, jobName }, 'Failed to register recurring BullMQ job');
      });
  }

  registerWorker<TPayload = Record<string, unknown>>(
    queueName: string,
    processor: JobProcessor<TPayload>,
  ): void {
    if (this.workers.has(queueName)) return;
    const worker = this.bindings.createWorker(queueName, this.keyPrefix, async (job) => {
      await processor({
        id: String(job.id ?? ''),
        queue: queueName,
        payload: job.data as TPayload,
        attempt: (job.attemptsMade ?? 0) + 1,
      });
    });
    this.workers.set(queueName, worker);
  }

  async enqueueOnce<TPayload = Record<string, unknown>>(
    queueName: string,
    jobId: string,
    payload: TPayload,
    options?: EnqueueJobOptions,
  ): Promise<{ enqueued: boolean; jobId: string }> {
    const queue = this.getOrCreateQueue(queueName);
    await queue.add(queueName, payload, {
      jobId,
      ...(options?.delayMs ? { delay: options.delayMs } : {}),
      attempts: options?.attempts ?? 5,
      backoff: { type: 'exponential', delay: options?.backoffMs ?? 2_000 },
      removeOnComplete: true,
    });
    return { enqueued: true, jobId };
  }

  async close(): Promise<void> {
    await Promise.all([
      ...Array.from(this.workers.values()).map((w) => w.close()),
      ...Array.from(this.queues.values()).map((q) => q.close()),
    ]);
    this.workers.clear();
    this.queues.clear();
  }

  private getOrCreateQueue(queueName: string): BullMqQueueLike {
    const existing = this.queues.get(queueName);
    if (existing) return existing;
    const created = this.bindings.createQueue(queueName, this.keyPrefix);
    this.queues.set(queueName, created);
    return created;
  }
}
