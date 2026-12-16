export const JOB_LOCK_PORT = Symbol('JOB_LOCK_PORT');

export interface JobLockPort {
  acquire(jobName: string, ownerId: string, ttlMs: number, now?: Date): Promise<boolean>;
  renew?(jobName: string, ownerId: string, ttlMs: number): Promise<boolean>;
  release(jobName: string, ownerId: string): Promise<void>;
}
