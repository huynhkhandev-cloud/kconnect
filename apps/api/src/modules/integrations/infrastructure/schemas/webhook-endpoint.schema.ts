import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { WEBHOOK_EVENT_TYPES, type WebhookEventType } from '@kconnect/shared';
import { HydratedDocument, Schema as MongooseSchema, Types } from 'mongoose';

@Schema({
  collection: 'webhook_endpoints',
  timestamps: { createdAt: 'created_at', updatedAt: 'updated_at' },
  versionKey: 'version',
})
export class WebhookEndpointDocument {
  _id!: Types.ObjectId;

  @Prop({ type: String, required: true, trim: true })
  name!: string;

  @Prop({ type: String, required: true, trim: true })
  url!: string;

  @Prop({ type: [String], enum: WEBHOOK_EVENT_TYPES, required: true })
  events!: WebhookEventType[];

  @Prop({ type: String, required: true })
  secret_encrypted!: string;

  @Prop({ type: Boolean, default: true })
  is_active!: boolean;

  @Prop({ type: MongooseSchema.Types.ObjectId, required: true, ref: 'users' })
  created_by_user_id!: Types.ObjectId;

  created_at!: Date;
  updated_at!: Date;
  version!: number;
}

export type HydratedWebhookEndpointDocument = HydratedDocument<WebhookEndpointDocument>;

export const WebhookEndpointSchema = SchemaFactory.createForClass(WebhookEndpointDocument);

WebhookEndpointSchema.index(
  { is_active: 1, events: 1 },
  { name: 'idx_webhook_endpoints_active_events' },
);
