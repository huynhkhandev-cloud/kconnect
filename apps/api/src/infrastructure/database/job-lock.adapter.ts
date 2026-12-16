import { Injectable } from '@nestjs/common';
import { InjectConnection } from '@nestjs/mongoose';
import type { Connection } from 'mongoose';
import type { JobLockPort } from '../../common/jobs/job-lock.port';
import { TenantContext } from '../../common/tenancy/tenant-context.util';

export function resolveScopedJobLockKey(jobName: string): string {
  if (jobName.startsWith('ws:') || jobName.startsWith('platform:')) {
    return jobName;
  }
  const workspaceId = TenantContext.get()?.workspaceId;
  return workspaceId ? `ws:${workspaceId}:${jobName}` : jobName;
}

interface JobLockRawDoc {
  _id: string;
  locked_by: string;
  locked_until: Date;
}

@Injectable()
export class DatabaseJobLockAdapter implements JobLockPort {
  constructor(@InjectConnection() private readonly connection: Connection) {}

  async acquire(
    jobName: string,
    ownerId: string,
    ttlMs: number,
    now = new Date(),
  ): Promise<boolean> {
    const lockKey = resolveScopedJobLockKey(jobName);
    const col = this.connection.collection<JobLockRawDoc>('job_locks');
    const lockedUntil = new Date(now.getTime() + ttlMs);
    try {
      const result = await col.findOneAndUpdate(
        {
          _id: lockKey,
          $or: [{ locked_until: { $lte: now } }, { locked_by: ownerId }],
        },
        {
          $set: {
            locked_by: ownerId,
            locked_until: lockedUntil,
          },
        },
        { upsert: true, returnDocument: 'after' },
      );
      return result?.locked_by === ownerId;
    } catch (err: unknown) {
      if ((err as { code?: number }).code === 11000) {
        return false;
      }
      throw err;
    }
  }

  async renew(jobName: string, ownerId: string, ttlMs: number): Promise<boolean> {
    const now = new Date();
    const result = await this.connection
      .collection<JobLockRawDoc>('job_locks')
      .updateOne(
        { _id: resolveScopedJobLockKey(jobName), locked_by: ownerId, locked_until: { $gt: now } },
        { $set: { locked_until: new Date(now.getTime() + ttlMs) } },
      );
    return result.matchedCount === 1;
  }

  async release(jobName: string, ownerId: string): Promise<void> {
    const lockKey = resolveScopedJobLockKey(jobName);
    const col = this.connection.collection<JobLockRawDoc>('job_locks');
    await col.deleteOne({ _id: lockKey, locked_by: ownerId });
  }
}
