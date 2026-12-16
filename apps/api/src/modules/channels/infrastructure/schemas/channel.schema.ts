import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Schema as MongooseSchema, Types } from 'mongoose';

@Schema({ _id: false })
export class PreChatFieldDocument {
  @Prop({ type: String, required: true, trim: true })
  key!: string;

  @Prop({ type: String, required: true, trim: true })
  label!: string;

  @Prop({ type: String, enum: ['text', 'email', 'select', 'textarea'], default: 'text' })
  type!: 'text' | 'email' | 'select' | 'textarea';

  @Prop({ type: Boolean, default: false })
  required!: boolean;

  @Prop({ type: [String], default: undefined })
  options?: string[];
}

@Schema({ _id: false })
export class PreChatFormSettingsDocument {
  @Prop({ type: Boolean, default: false })
  is_enabled!: boolean;

  @Prop({ type: [PreChatFieldDocument], default: () => [] })
  fields!: PreChatFieldDocument[];

  @Prop({ type: MongooseSchema.Types.Mixed, default: undefined })
  topic_category_map?: Record<string, string>;
}

@Schema({ _id: false })
export class ProactiveTriggerRuleDocument {
  @Prop({ type: String, required: true, trim: true })
  id!: string;

  @Prop({ type: String, required: true, trim: true })
  name!: string;

  @Prop({ type: Boolean, default: true })
  is_active!: boolean;

  @Prop({ type: String, required: true, trim: true })
  message!: string;

  @Prop({ type: String, default: undefined })
  url_contains?: string;

  @Prop({ type: Number, default: 5, min: 0 })
  delay_seconds!: number;

  @Prop({ type: Boolean, default: false })
  returning_visitor_only!: boolean;

  @Prop({ type: Number, default: 1, min: 1 })
  max_impressions_per_visitor!: number;

  @Prop({ type: Number, default: 1440, min: 1 })
  cooldown_minutes!: number;
}

@Schema({ _id: false })
export class WidgetSettingsDocument {
  @Prop({ type: String, default: '#1d4ed8' })
  primary_color!: string;

  @Prop({ type: String, default: 'Hi! How can we help you today?' })
  greeting!: string;

  @Prop({
    type: String,
    default: 'We are currently offline. Leave your email and we will get back to you.',
  })
  offline_message!: string;

  @Prop({ type: String, enum: ['left', 'right'], default: 'right' })
  position!: 'left' | 'right';

  @Prop({ type: String, enum: ['vi', 'en'], default: 'vi' })
  locale_default!: 'vi' | 'en';

  @Prop({ type: Boolean, default: true })
  show_agent_avatars!: boolean;

  @Prop({
    type: PreChatFormSettingsDocument,
    default: () => ({ is_enabled: false, fields: [] }),
  })
  pre_chat_form!: PreChatFormSettingsDocument;

  @Prop({ type: [ProactiveTriggerRuleDocument], default: () => [] })
  proactive_triggers!: ProactiveTriggerRuleDocument[];
}

@Schema({
  collection: 'channels',
  timestamps: { createdAt: 'created_at', updatedAt: 'updated_at' },
  versionKey: 'version',
})
export class ChannelDocument {
  @Prop({ type: Types.ObjectId, default: null })
  workspace_id!: Types.ObjectId | null;

  _id!: Types.ObjectId;

  @Prop({ type: String, required: true, trim: true })
  name!: string;

  @Prop({
    type: String,
    enum: ['web_chat', 'contact_form', 'email', 'zalo', 'facebook'],
    default: 'web_chat',
  })
  type!: 'web_chat' | 'contact_form' | 'email' | 'zalo' | 'facebook';

  @Prop({ type: String, required: true })
  public_token!: string;

  @Prop({ type: String, default: null })
  identity_secret_encrypted!: string | null;

  @Prop({ type: [String], default: () => [] })
  allowed_origins!: string[];

  @Prop({ type: Boolean, default: false })
  is_identity_verification_required!: boolean;

  @Prop({ type: Boolean, default: false })
  requires_consent!: boolean;

  @Prop({ type: MongooseSchema.Types.ObjectId, default: null, ref: 'teams' })
  default_team_id!: Types.ObjectId | null;

  @Prop({ type: MongooseSchema.Types.ObjectId, default: null, ref: 'business_hours' })
  business_hours_id!: Types.ObjectId | null;

  @Prop({
    type: WidgetSettingsDocument,
    default: () => ({
      primary_color: '#1d4ed8',
      greeting: 'Hi! How can we help you today?',
      offline_message: 'We are currently offline. Leave your email and we will get back to you.',
      position: 'right',
      locale_default: 'vi',
      show_agent_avatars: true,
      pre_chat_form: { is_enabled: false, fields: [] },
    }),
  })
  widget_settings!: WidgetSettingsDocument;

  @Prop({ type: MongooseSchema.Types.Mixed, default: () => ({}) })
  config!: Record<string, unknown>;

  @Prop({ type: Boolean, default: true })
  is_active!: boolean;

  @Prop({ type: Date, default: null })
  deleted_at!: Date | null;

  created_at!: Date;
  updated_at!: Date;
  version!: number;
}

export type HydratedChannelDocument = HydratedDocument<ChannelDocument>;

export const ChannelSchema = SchemaFactory.createForClass(ChannelDocument);

ChannelSchema.index(
  { public_token: 1 },
  {
    name: 'uq_channels_public_token',
    unique: true,
    partialFilterExpression: { deleted_at: null },
  },
);
ChannelSchema.index(
  { public_token: 1, deleted_at: 1 },
  { name: 'idx_channels_public_token_deleted_at' },
);
ChannelSchema.index({ type: 1 }, { name: 'idx_channels_type' });
