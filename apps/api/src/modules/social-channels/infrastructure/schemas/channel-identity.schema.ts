import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Schema as MongooseSchema, Types } from 'mongoose';
import { SOCIAL_CHANNEL_KINDS, type SocialChannelKind } from '@kconnect/shared';

export type ChannelIdentityDocument = HydratedDocument<ChannelIdentitySchemaModel>;

@Schema({
  collection: 'channel_identities',
  timestamps: { createdAt: 'created_at', updatedAt: 'updated_at' },
  versionKey: 'version',
})
export class ChannelIdentitySchemaModel {
  @Prop({ type: Types.ObjectId, required: true, index: true })
  workspace_id!: Types.ObjectId;

  @Prop({ type: Types.ObjectId, required: true, index: true })
  channel_account_id!: Types.ObjectId;

  @Prop({ type: String, required: true, enum: SOCIAL_CHANNEL_KINDS })
  kind!: SocialChannelKind;

  @Prop({ type: String, required: true, trim: true })
  external_user_id!: string;

  @Prop({ type: Types.ObjectId, default: null, index: true })
  contact_id!: Types.ObjectId | null;

  @Prop({ type: String, default: null })
  display_name!: string | null;

  @Prop({ type: String, default: null })
  avatar_url!: string | null;

  @Prop({ type: String, default: null })
  phone!: string | null;

  @Prop({ type: MongooseSchema.Types.Mixed, default: () => ({}) })
  profile_snapshot!: Record<string, unknown>;

  @Prop({ type: Date, default: null })
  last_interaction_at!: Date | null;

  created_at!: Date;
  updated_at!: Date;
  version!: number;
}

export const ChannelIdentitySchema = SchemaFactory.createForClass(ChannelIdentitySchemaModel);
ChannelIdentitySchema.index(
  { workspace_id: 1, channel_account_id: 1, external_user_id: 1 },
  { unique: true },
);
ChannelIdentitySchema.index({ workspace_id: 1, kind: 1, external_user_id: 1 });
