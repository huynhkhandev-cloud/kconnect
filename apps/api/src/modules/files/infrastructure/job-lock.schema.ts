import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type JobLockDocument = HydratedDocument<JobLock>;

@Schema({
  collection: 'job_locks',
  timestamps: { createdAt: 'created_at', updatedAt: 'updated_at' },
  versionKey: 'version',
})
export class JobLock {
  @Prop({ type: String, required: true })
  _id!: string;

  @Prop({ type: String, required: true })
  locked_by!: string;

  @Prop({ type: Date, required: true })
  locked_until!: Date;

  created_at!: Date;
  updated_at!: Date;
}

export const JobLockSchema = SchemaFactory.createForClass(JobLock);
