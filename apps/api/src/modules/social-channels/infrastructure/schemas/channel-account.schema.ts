import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types } from 'mongoose';
import {
  SOCIAL_ACCOUNT_HEALTH_STATUSES,
  SOCIAL_CHANNEL_KINDS,
  type SocialAccountHealthStatus,
  type SocialChannelKind,
} from '@kconnect/shared';

export type ChannelAccountDocument = HydratedDocument<ChannelAccountSchemaModel>;

@Schema({
  collection: 'channel_accounts',
  timestamps: { createdAt: 'created_at', updatedAt: 'updated_at' },
  versionKey: 'version',
})
export class ChannelAccountSchemaModel {
  @Prop({ type: Types.ObjectId, required: true, index: true })
  workspace_id!: Types.ObjectId;

  @Prop({ type: String, required: true, enum: SOCIAL_CHANNEL_KINDS })
  kind!: SocialChannelKind;

  @Prop({ type: String, required: true, trim: true })
  external_id!: string;

  @Prop({ type: String, required: true, trim: true })
  display_name!: string;

  @Prop({ type: String, required: true })
  credentials_ciphertext!: string;

  @Prop({ type: String, default: null })
  webhook_secret_ciphertext!: string | null;

  @Prop({ type: String, required: true, enum: SOCIAL_ACCOUNT_HEALTH_STATUSES, default: 'ok' })
  status!: SocialAccountHealthStatus;

  @Prop({ type: Date, default: null })
  token_expires_at!: Date | null;

  @Prop({ type: Date, default: null })
  last_activity_at!: Date | null;

  @Prop({ type: String, default: null })
  last_error!: string | null;

  @Prop({ type: String, default: null })
  risk_consent_version!: string | null;

  @Prop({ type: Types.ObjectId, default: null })
  risk_consent_accepted_by!: Types.ObjectId | null;

  @Prop({ type: Date, default: null })
  risk_consent_accepted_at!: Date | null;

  @Prop({ type: Number, default: null })
  daily_message_cap!: number | null;

  @Prop({ type: Number, default: null })
  min_delay_ms!: number | null;

  @Prop({ type: Number, required: true, default: 0, min: 0 })
  daily_sent_count!: number;

  @Prop({ type: String, default: null })
  daily_sent_date!: string | null;

  created_at!: Date;
  updated_at!: Date;
  version!: number;
}

export const ChannelAccountSchema = SchemaFactory.createForClass(ChannelAccountSchemaModel);
ChannelAccountSchema.index({ workspace_id: 1, kind: 1, external_id: 1 }, { unique: true });
ChannelAccountSchema.index({ workspace_id: 1, status: 1 });
ChannelAccountSchema.index({ token_expires_at: 1 });
