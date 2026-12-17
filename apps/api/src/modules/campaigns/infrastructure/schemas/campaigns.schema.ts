import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Schema as MongooseSchema, Types } from 'mongoose';
import {
  CAMPAIGN_CHANNELS,
  CAMPAIGN_RECIPIENT_STATUSES,
  CAMPAIGN_STATUSES,
  type CampaignChannel,
  type CampaignRecipientStatus,
  type CampaignStatus,
  type EmailDesignBlock,
} from '@kconnect/shared';

export type MessageTemplateDocument = HydratedDocument<MessageTemplateSchemaModel>;

@Schema({
  collection: 'message_templates',
  timestamps: { createdAt: 'created_at', updatedAt: 'updated_at' },
  versionKey: 'version',
})
export class MessageTemplateSchemaModel {
  @Prop({ type: Types.ObjectId, required: true, index: true })
  workspace_id!: Types.ObjectId;

  @Prop({ type: String, required: true, enum: CAMPAIGN_CHANNELS })
  channel!: CampaignChannel;

  @Prop({ type: String, required: true, trim: true })
  name!: string;

  @Prop({ type: String, default: null })
  subject!: string | null;

  @Prop({ type: String, default: null })
  preheader!: string | null;

  @Prop({ type: MongooseSchema.Types.Mixed, default: () => [] })
  blocks!: EmailDesignBlock[];

  @Prop({ type: String, default: '' })
  html!: string;

  @Prop({ type: String, default: '' })
  text!: string;

  @Prop({ type: String, default: null })
  external_template_id!: string | null;

  @Prop({ type: [String], default: () => [] })
  variables!: string[];

  @Prop({ type: String, enum: ['approved', 'pending', 'rejected'], default: 'approved' })
  approval_status!: 'approved' | 'pending' | 'rejected';

  @Prop({ type: [String], default: () => [] })
  warnings!: string[];

  @Prop({ type: Types.ObjectId, default: null })
  created_by!: Types.ObjectId | null;

  created_at!: Date;
  updated_at!: Date;
  version!: number;
}
export const MessageTemplateSchema = SchemaFactory.createForClass(MessageTemplateSchemaModel);
MessageTemplateSchema.index({ workspace_id: 1, created_at: -1 });

export type SendingDomainDocument = HydratedDocument<SendingDomainSchemaModel>;

@Schema({
  collection: 'sending_domains',
  timestamps: { createdAt: 'created_at', updatedAt: 'updated_at' },
  versionKey: 'version',
})
export class SendingDomainSchemaModel {
  @Prop({ type: Types.ObjectId, required: true, index: true })
  workspace_id!: Types.ObjectId;

  @Prop({ type: String, required: true, lowercase: true, trim: true })
  domain!: string;

  @Prop({ type: Boolean, default: false })
  verified!: boolean;

  @Prop({ type: MongooseSchema.Types.Mixed, default: () => [] })
  dns_records!: Array<{ type: 'TXT' | 'CNAME'; host: string; value: string }>;

  @Prop({ type: Date, default: null })
  verified_at!: Date | null;

  created_at!: Date;
  updated_at!: Date;
  version!: number;
}
export const SendingDomainSchema = SchemaFactory.createForClass(SendingDomainSchemaModel);
SendingDomainSchema.index({ workspace_id: 1, domain: 1 }, { unique: true });

export type SuppressionEntryDocument = HydratedDocument<SuppressionEntrySchemaModel>;

@Schema({
  collection: 'suppression_entries',
  timestamps: { createdAt: 'created_at', updatedAt: 'updated_at' },
  versionKey: 'version',
})
export class SuppressionEntrySchemaModel {
  @Prop({ type: Types.ObjectId, required: true, index: true })
  workspace_id!: Types.ObjectId;

  @Prop({ type: String, required: true, enum: CAMPAIGN_CHANNELS })
  channel!: CampaignChannel;

  @Prop({ type: String, required: true, lowercase: true, trim: true })
  address!: string;

  @Prop({
    type: String,
    enum: ['unsubscribe', 'hard_bounce', 'complaint', 'manual'],
    default: 'manual',
  })
  reason!: 'unsubscribe' | 'hard_bounce' | 'complaint' | 'manual';

  created_at!: Date;
  updated_at!: Date;
  version!: number;
}
export const SuppressionEntrySchema = SchemaFactory.createForClass(SuppressionEntrySchemaModel);
SuppressionEntrySchema.index({ workspace_id: 1, channel: 1, address: 1 }, { unique: true });

export type CampaignDocument = HydratedDocument<CampaignSchemaModel>;

@Schema({
  collection: 'campaigns',
  timestamps: { createdAt: 'created_at', updatedAt: 'updated_at' },
  versionKey: 'version',
})
export class CampaignSchemaModel {
  @Prop({ type: Types.ObjectId, required: true, index: true })
  workspace_id!: Types.ObjectId;

  @Prop({ type: String, required: true, trim: true })
  name!: string;

  @Prop({ type: String, default: null })
  objective!: string | null;

  @Prop({ type: String, required: true, enum: CAMPAIGN_CHANNELS })
  channel!: CampaignChannel;

  @Prop({ type: Types.ObjectId, required: true })
  template_id!: Types.ObjectId;

  @Prop({ type: Types.ObjectId, required: true })
  segment_id!: Types.ObjectId;

  @Prop({ type: Types.ObjectId, default: null })
  sending_domain_id!: Types.ObjectId | null;

  @Prop({ type: String, required: true, enum: CAMPAIGN_STATUSES, default: 'draft' })
  status!: CampaignStatus;

  @Prop({ type: Date, default: null })
  scheduled_at!: Date | null;

  @Prop({ type: String, default: 'Asia/Ho_Chi_Minh' })
  timezone!: string;

  @Prop({ type: Boolean, default: false })
  is_otp!: boolean;

  @Prop({ type: MongooseSchema.Types.Mixed, default: () => ({}) })
  totals!: Record<string, number>;

  @Prop({ type: Types.ObjectId, default: null })
  created_by!: Types.ObjectId | null;

  @Prop({ type: Date, default: null })
  started_at!: Date | null;

  @Prop({ type: Date, default: null })
  finished_at!: Date | null;

  created_at!: Date;
  updated_at!: Date;
  version!: number;
}
export const CampaignSchema = SchemaFactory.createForClass(CampaignSchemaModel);
CampaignSchema.index({ workspace_id: 1, created_at: -1 });

export type CampaignRecipientDocument = HydratedDocument<CampaignRecipientSchemaModel>;

@Schema({
  collection: 'campaign_recipients',
  timestamps: { createdAt: 'created_at', updatedAt: 'updated_at' },
  versionKey: 'version',
})
export class CampaignRecipientSchemaModel {
  @Prop({ type: Types.ObjectId, required: true, index: true })
  workspace_id!: Types.ObjectId;

  @Prop({ type: Types.ObjectId, required: true, index: true })
  campaign_id!: Types.ObjectId;

  @Prop({ type: Types.ObjectId, required: true })
  customer_id!: Types.ObjectId;

  @Prop({ type: Number, required: true, default: 0 })
  step_index!: number;

  @Prop({ type: String, required: true, enum: CAMPAIGN_CHANNELS })
  channel!: CampaignChannel;

  @Prop({ type: String, required: true })
  address!: string;

  @Prop({ type: String, required: true, enum: CAMPAIGN_RECIPIENT_STATUSES })
  status!: CampaignRecipientStatus;

  @Prop({ type: String, default: null, index: true })
  provider_message_id!: string | null;

  @Prop({ type: Number, default: 0 })
  cost_vnd!: number;

  @Prop({ type: String, default: null })
  error!: string | null;

  created_at!: Date;
  updated_at!: Date;
  version!: number;
}
export const CampaignRecipientSchema = SchemaFactory.createForClass(CampaignRecipientSchemaModel);
CampaignRecipientSchema.index(
  { workspace_id: 1, campaign_id: 1, customer_id: 1, step_index: 1 },
  { unique: true },
);
