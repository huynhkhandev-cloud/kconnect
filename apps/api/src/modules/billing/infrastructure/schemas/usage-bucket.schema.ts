import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types } from 'mongoose';
import { BUCKET_SOURCES, type BucketSource } from '@kconnect/shared';

export type UsageBucketDocument = HydratedDocument<UsageBucketSchemaModel>;

@Schema({
  collection: 'usage_buckets',
  timestamps: { createdAt: 'created_at', updatedAt: 'updated_at' },
  versionKey: 'version',
})
export class UsageBucketSchemaModel {
  @Prop({ type: Types.ObjectId, required: true, index: true })
  workspace_id!: Types.ObjectId;

  @Prop({ type: String, required: true, trim: true })
  bucket_key!: string;

  @Prop({ type: String, required: true, enum: BUCKET_SOURCES })
  source!: BucketSource;

  @Prop({ type: Types.ObjectId, default: null })
  source_ref!: Types.ObjectId | null;

  @Prop({ type: Number, required: true, min: 0 })
  granted!: number;

  @Prop({ type: Number, required: true, default: 0, min: 0 })
  used!: number;

  @Prop({ type: Date, default: null })
  period_start!: Date | null;

  @Prop({ type: Date, default: null })
  period_end!: Date | null;

  @Prop({ type: Date, default: null })
  expires_at!: Date | null;

  created_at!: Date;
  updated_at!: Date;
  version!: number;
}

export const UsageBucketSchema = SchemaFactory.createForClass(UsageBucketSchemaModel);
UsageBucketSchema.index({ workspace_id: 1, bucket_key: 1, expires_at: 1 });
UsageBucketSchema.index(
  { workspace_id: 1, bucket_key: 1, source: 1, period_start: 1 },
  { unique: true, partialFilterExpression: { source: 'plan' } },
);
