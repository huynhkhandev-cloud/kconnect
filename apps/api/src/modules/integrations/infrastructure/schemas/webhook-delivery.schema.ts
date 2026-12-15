import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import {
  WEBHOOK_DELIVERY_STATUSES,
  WEBHOOK_EVENT_TYPES,
  type WebhookDeliveryStatus,
  type WebhookEventType,
} from '@kconnect/shared';
import { HydratedDocument, Schema as MongooseSchema, Types } from 'mongoose';

@Schema({
  collection: 'webhook_deliveries',
  timestamps: { createdAt: 'created_at', updatedAt: 'updated_at' },
  versionKey: 'version',
})
export class WebhookDeliveryDocument {
  _id!: Types.ObjectId;

  @Prop({ type: MongooseSchema.Types.ObjectId, required: true, ref: 'webhook_endpoints' })
  endpoint_id!: Types.ObjectId;

  @Prop({ type: String, required: true })
  delivery_id!: string;

  @Prop({ type: String, enum: WEBHOOK_EVENT_TYPES, required: true })
  event_type!: WebhookEventType;

  @Prop({ type: MongooseSchema.Types.Mixed, default: {} })
  payload!: Record<string, unknown>;

  @Prop({ type: String, enum: WEBHOOK_DELIVERY_STATUSES, default: 'pending' })
  status!: WebhookDeliveryStatus;

  @Prop({ type: Number, default: 0, min: 0 })
  attempt_count!: number;

  @Prop({ type: Number, default: 5, min: 1 })
  max_attempts!: number;

  @Prop({ type: Number, default: null })
  response_status!: number | null;

  @Prop({ type: String, default: null })
  error_message!: string | null;

  @Prop({ type: Date, default: null })
  next_retry_at!: Date | null;

  @Prop({ type: Date, default: null })
  delivered_at!: Date | null;

  created_at!: Date;
  updated_at!: Date;
  version!: number;
}

export type HydratedWebhookDeliveryDocument = HydratedDocument<WebhookDeliveryDocument>;

export const WebhookDeliverySchema = SchemaFactory.createForClass(WebhookDeliveryDocument);

WebhookDeliverySchema.index(
  { endpoint_id: 1, created_at: -1 },
  { name: 'idx_webhook_deliveries_endpoint_created' },
);
WebhookDeliverySchema.index(
  { status: 1, next_retry_at: 1 },
  { name: 'idx_webhook_deliveries_retry_due' },
);
WebhookDeliverySchema.index(
  { created_at: 1 },
  { name: 'ttl_webhook_deliveries_30d', expireAfterSeconds: 30 * 86_400 },
);
