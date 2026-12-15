export const JOB_SCHEDULER_PORT = Symbol('JOB_SCHEDULER_PORT');

export interface EnqueueJobOptions {
  delayMs?: number;
  attempts?: number;
  backoffMs?: number;
}

export interface JobDescriptor<TPayload = Record<string, unknown>> {
  id: string;
  queue: string;
  payload: TPayload;
  attempt: number;
}

export type JobProcessor<TPayload = Record<string, unknown>> = (
  job: JobDescriptor<TPayload>,
) => Promise<void>;

/**
 * Pluggable background job scheduler port (docs/03-architecture.md §8).
 * Supports single-instance `in_process` timers and multi-instance `bullmq` (Redis noeviction).
 */
export interface JobSchedulerPort {
  getDriverName(): 'in_process' | 'bullmq';
  scheduleRecurring(jobName: string, intervalMs: number, handler: () => Promise<void>): void;
  registerWorker<TPayload = Record<string, unknown>>(
    queueName: string,
    processor: JobProcessor<TPayload>,
  ): void;
  enqueueOnce<TPayload = Record<string, unknown>>(
    queueName: string,
    jobId: string,
    payload: TPayload,
    options?: EnqueueJobOptions,
  ): Promise<{ enqueued: boolean; jobId: string }>;
  close(): Promise<void>;
}
