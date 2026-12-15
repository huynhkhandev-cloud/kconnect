import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types } from 'mongoose';

export type UsageEventDocument = HydratedDocument<UsageEventSchemaModel>;

const USAGE_EVENT_TTL_SECONDS = 120 * 24 * 60 * 60; // 120 days per docs/18 §3

@Schema({
  collection: 'usage_events',
  timestamps: { createdAt: 'created_at', updatedAt: 'updated_at' },
  versionKey: 'version',
})
export class UsageEventSchemaModel {
  @Prop({ type: Types.ObjectId, required: true, index: true })
  workspace_id!: Types.ObjectId;

  @Prop({ type: String, required: true, trim: true })
  bucket_key!: string;

  @Prop({ type: Types.ObjectId, required: true, index: true })
  bucket_id!: Types.ObjectId;

  @Prop({ type: Number, required: true })
  amount!: number;

  @Prop({ type: String, required: true, trim: true })
  idempotency_key!: string;

  @Prop({ type: String, required: true, trim: true })
  ref_type!: string;

  @Prop({ type: String, required: true, trim: true })
  ref_id!: string;

  created_at!: Date;
  updated_at!: Date;
  version!: number;
}

export const UsageEventSchema = SchemaFactory.createForClass(UsageEventSchemaModel);
UsageEventSchema.index({ workspace_id: 1, idempotency_key: 1 }, { unique: true });
UsageEventSchema.index({ created_at: 1 }, { expireAfterSeconds: USAGE_EVENT_TTL_SECONDS });
