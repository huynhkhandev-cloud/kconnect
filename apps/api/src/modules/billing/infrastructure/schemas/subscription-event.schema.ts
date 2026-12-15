import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Schema as MongooseSchema, Types } from 'mongoose';
import { SUBSCRIPTION_EVENT_TYPES, type SubscriptionEventType } from '@kconnect/shared';

export type SubscriptionEventDocument = HydratedDocument<SubscriptionEventSchemaModel>;

@Schema({
  collection: 'subscription_events',
  timestamps: { createdAt: 'created_at', updatedAt: 'updated_at' },
  versionKey: 'version',
})
export class SubscriptionEventSchemaModel {
  @Prop({ type: Types.ObjectId, required: true, index: true })
  workspace_id!: Types.ObjectId;

  @Prop({ type: Types.ObjectId, required: true, index: true })
  subscription_id!: Types.ObjectId;

  @Prop({ type: String, required: true, enum: SUBSCRIPTION_EVENT_TYPES })
  type!: SubscriptionEventType;

  @Prop({ type: Types.ObjectId, default: null })
  actor_user_id!: Types.ObjectId | null;

  @Prop({ type: String, default: null })
  reason!: string | null;

  @Prop({ type: MongooseSchema.Types.Mixed, required: true, default: {} })
  metadata!: Record<string, unknown>;

  created_at!: Date;
  updated_at!: Date;
  version!: number;
}

export const SubscriptionEventSchema = SchemaFactory.createForClass(SubscriptionEventSchemaModel);
SubscriptionEventSchema.index({ workspace_id: 1, created_at: -1 });
