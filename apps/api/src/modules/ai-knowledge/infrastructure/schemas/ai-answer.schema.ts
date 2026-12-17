import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types } from 'mongoose';
import { AI_ANSWER_OUTCOMES, AI_MODES, type AiAnswerOutcome, type AiMode } from '@kconnect/shared';

export type AiAnswerDocument = HydratedDocument<AiAnswerSchemaModel>;

const AI_ANSWER_TTL_SECONDS = 180 * 24 * 60 * 60; // 180 days retention

@Schema({ _id: false })
export class AiCitationSchemaModel {
  @Prop({ type: String, required: true })
  document_id!: string;

  @Prop({ type: String, required: true })
  title!: string;

  @Prop({ type: String, default: null })
  excerpt!: string | null;

  @Prop({ type: Number, default: null })
  score!: number | null;
}

const AiCitationSchema = SchemaFactory.createForClass(AiCitationSchemaModel);

@Schema({
  collection: 'ai_answers',
  timestamps: { createdAt: 'created_at', updatedAt: 'updated_at' },
  versionKey: 'version',
})
export class AiAnswerSchemaModel {
  @Prop({ type: Types.ObjectId, required: true, index: true })
  workspace_id!: Types.ObjectId;

  @Prop({ type: Types.ObjectId, default: null, index: true })
  ticket_id!: Types.ObjectId | null;

  @Prop({ type: String, required: true })
  message_id!: string;

  @Prop({ type: String, required: true, enum: AI_MODES })
  mode!: AiMode;

  @Prop({ type: String, required: true, enum: AI_ANSWER_OUTCOMES })
  outcome!: AiAnswerOutcome;

  @Prop({ type: String, default: null })
  handoff_reason!: string | null;

  @Prop({ type: String, default: null })
  hub_audit_id!: string | null;

  @Prop({ type: String, default: null })
  answer_preview!: string | null;

  @Prop({ type: [AiCitationSchema], required: true, default: [] })
  citations!: AiCitationSchemaModel[];

  @Prop({ type: Number, required: true, default: 0, min: 0 })
  credits!: number;

  @Prop({ type: Number, required: true, default: 0, min: 0 })
  tokens_in!: number;

  @Prop({ type: Number, required: true, default: 0, min: 0 })
  tokens_out!: number;

  @Prop({ type: Number, required: true, default: 0, min: 0 })
  latency_ms!: number;

  created_at!: Date;
  updated_at!: Date;
  version!: number;
}

export const AiAnswerSchema = SchemaFactory.createForClass(AiAnswerSchemaModel);
AiAnswerSchema.index({ workspace_id: 1, message_id: 1 }, { unique: true });
AiAnswerSchema.index({ workspace_id: 1, created_at: -1 });
AiAnswerSchema.index({ workspace_id: 1, ticket_id: 1, outcome: 1 });
AiAnswerSchema.index({ created_at: 1 }, { expireAfterSeconds: AI_ANSWER_TTL_SECONDS });
