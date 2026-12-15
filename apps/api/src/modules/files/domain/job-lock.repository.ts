export const JOB_LOCK_REPOSITORY = Symbol('JOB_LOCK_REPOSITORY');

export interface JobLockRepository {
  acquire(jobName: string, ownerId: string, ttlMs: number, now?: Date): Promise<boolean>;
  release(jobName: string, ownerId: string): Promise<void>;
}
