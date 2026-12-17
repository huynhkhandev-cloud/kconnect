import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Schema as MongooseSchema, Types } from 'mongoose';
import {
  AI_MODES,
  AI_PROVIDERS,
  HUB_CONNECTION_STATUSES,
  type AiGuardrails,
  type AiMode,
  type AiProviderType,
  type HubConnectionStatus,
} from '@kconnect/shared';
import { DEFAULT_AI_GUARDRAILS } from '../../domain/ai-knowledge.entity';

export type AiSettingsDocument = HydratedDocument<AiSettingsSchemaModel>;

@Schema({ _id: false })
export class AiHubStateSchemaModel {
  @Prop({ type: String, default: null })
  base_url!: string | null;

  @Prop({ type: String, default: null })
  org_id!: string | null;

  @Prop({ type: String, default: null })
  key_ciphertext!: string | null;

  @Prop({ type: String, default: null })
  key_last4!: string | null;

  @Prop({ type: String, required: true, enum: HUB_CONNECTION_STATUSES, default: 'unverified' })
  status!: HubConnectionStatus;

  @Prop({ type: Date, default: null })
  last_checked_at!: Date | null;

  @Prop({ type: String, default: null })
  last_error!: string | null;

  @Prop({ type: [String], required: true, default: [] })
  warnings!: string[];
}

const AiHubStateSchema = SchemaFactory.createForClass(AiHubStateSchemaModel);

@Schema({
  collection: 'ai_settings',
  timestamps: { createdAt: 'created_at', updatedAt: 'updated_at' },
  versionKey: 'version',
})
export class AiSettingsSchemaModel {
  @Prop({ type: Types.ObjectId, required: true, unique: true })
  workspace_id!: Types.ObjectId;

  @Prop({ type: String, required: true, enum: AI_MODES, default: 'off' })
  mode!: AiMode;

  @Prop({ type: [Types.ObjectId], required: true, default: [] })
  channels!: Types.ObjectId[];

  @Prop({ type: String, required: true, enum: AI_PROVIDERS, default: 'context_hub' })
  provider!: AiProviderType;

  @Prop({
    type: AiHubStateSchema,
    required: true,
    default: () => ({ status: 'unverified', warnings: [] }),
  })
  hub!: AiHubStateSchemaModel;

  @Prop({
    type: MongooseSchema.Types.Mixed,
    required: true,
    default: () => ({ ...DEFAULT_AI_GUARDRAILS }),
  })
  guardrails!: AiGuardrails;

  @Prop({ type: Types.ObjectId, default: null })
  updated_by!: Types.ObjectId | null;

  created_at!: Date;
  updated_at!: Date;
  version!: number;
}

export const AiSettingsSchema = SchemaFactory.createForClass(AiSettingsSchemaModel);
AiSettingsSchema.index({ workspace_id: 1, 'hub.status': 1 });
