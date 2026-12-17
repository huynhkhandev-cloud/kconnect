import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types } from 'mongoose';
import {
  OUTBOUND_DELIVERY_STATUSES,
  SOCIAL_CHANNEL_KINDS,
  type OutboundDeliveryStatus,
  type SocialChannelKind,
} from '@kconnect/shared';

export type OutboundDeliveryDocument = HydratedDocument<OutboundDeliverySchemaModel>;

@Schema({
  collection: 'outbound_deliveries',
  timestamps: { createdAt: 'created_at', updatedAt: 'updated_at' },
  versionKey: 'version',
})
export class OutboundDeliverySchemaModel {
  @Prop({ type: Types.ObjectId, required: true, index: true })
  workspace_id!: Types.ObjectId;

  @Prop({ type: Types.ObjectId, required: true, index: true })
  channel_account_id!: Types.ObjectId;

  @Prop({ type: Types.ObjectId, default: null, index: true })
  ticket_id!: Types.ObjectId | null;

  @Prop({ type: String, required: true })
  message_id!: string;

  @Prop({ type: String, default: null })
  external_message_id!: string | null;

  @Prop({ type: String, required: true, enum: SOCIAL_CHANNEL_KINDS })
  kind!: SocialChannelKind;

  @Prop({ type: String, required: true, enum: OUTBOUND_DELIVERY_STATUSES, default: 'queued' })
  status!: OutboundDeliveryStatus;

  @Prop({ type: String, default: null })
  messaging_tag!: string | null;

  @Prop({ type: String, default: null })
  error!: string | null;

  @Prop({ type: Number, required: true, default: 1, min: 0 })
  attempts!: number;

  @Prop({ type: Number, required: true, default: 0, min: 0 })
  cost_vnd!: number;

  created_at!: Date;
  updated_at!: Date;
  version!: number;
}

export const OutboundDeliverySchema = SchemaFactory.createForClass(OutboundDeliverySchemaModel);
OutboundDeliverySchema.index({ workspace_id: 1, status: 1, created_at: -1 });
OutboundDeliverySchema.index({ workspace_id: 1, channel_account_id: 1, created_at: -1 });
