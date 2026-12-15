import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, trusted } from 'mongoose';
import type { JobLockRepository } from '../domain/job-lock.repository';
import { JobLock, type JobLockDocument } from './job-lock.schema';

@Injectable()
export class JobLockMongoRepository implements JobLockRepository {
  constructor(
    @InjectModel(JobLock.name)
    private readonly model: Model<JobLockDocument>,
  ) {}

  async acquire(
    jobName: string,
    ownerId: string,
    ttlMs: number,
    now = new Date(),
  ): Promise<boolean> {
    const lockedUntil = new Date(now.getTime() + ttlMs);

    // First try updating an expired lock or lock already owned by this owner
    const updated = await this.model
      .findOneAndUpdate(
        {
          _id: jobName,
          $or: trusted([{ locked_until: trusted({ $lte: now }) }, { locked_by: ownerId }]),
        },
        {
          $set: { locked_by: ownerId, locked_until: lockedUntil },
        },
        { new: true },
      )
      .lean()
      .exec();

    if (updated) {
      return true;
    }

    // Otherwise try atomic insert (duplicate key 11000 means another worker holds a live lock)
    try {
      await this.model.create({
        _id: jobName,
        locked_by: ownerId,
        locked_until: lockedUntil,
      });
      return true;
    } catch (err: unknown) {
      const code = (err as { code?: number }).code;
      if (code === 11000) {
        return false;
      }
      throw err;
    }
  }

  async release(jobName: string, ownerId: string): Promise<void> {
    await this.model.deleteOne({ _id: jobName, locked_by: ownerId }).exec();
  }
}
