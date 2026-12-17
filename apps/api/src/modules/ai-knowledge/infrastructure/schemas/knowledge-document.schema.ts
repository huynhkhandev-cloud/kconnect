import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types } from 'mongoose';
import {
  KNOWLEDGE_DOCUMENT_FORMATS,
  KNOWLEDGE_DOCUMENT_SOURCES,
  KNOWLEDGE_DOCUMENT_STATUSES,
  KNOWLEDGE_SENSITIVITIES,
  type KnowledgeDocumentFormat,
  type KnowledgeDocumentSource,
  type KnowledgeDocumentStatus,
  type KnowledgeSensitivity,
} from '@kconnect/shared';

export type KnowledgeDocumentDoc = HydratedDocument<KnowledgeDocumentSchemaModel>;

@Schema({
  collection: 'knowledge_documents',
  timestamps: { createdAt: 'created_at', updatedAt: 'updated_at' },
  versionKey: 'version',
})
export class KnowledgeDocumentSchemaModel {
  @Prop({ type: Types.ObjectId, required: true, index: true })
  workspace_id!: Types.ObjectId;

  @Prop({ type: String, required: true, trim: true })
  title!: string;

  @Prop({ type: String, required: true, enum: KNOWLEDGE_DOCUMENT_SOURCES, default: 'docs' })
  source!: KnowledgeDocumentSource;

  @Prop({ type: String, required: true, enum: KNOWLEDGE_DOCUMENT_FORMATS, default: 'markdown' })
  format!: KnowledgeDocumentFormat;

  @Prop({ type: String, required: true, enum: ['vi', 'en'], default: 'vi' })
  language!: 'vi' | 'en';

  @Prop({ type: String, required: true })
  body!: string;

  @Prop({ type: String, required: true })
  body_hash!: string;

  @Prop({ type: String, required: true })
  external_id!: string;

  @Prop({ type: String, default: null })
  hub_document_id!: string | null;

  @Prop({ type: String, default: null })
  hub_job_id!: string | null;

  @Prop({ type: String, required: true, enum: KNOWLEDGE_DOCUMENT_STATUSES, default: 'pending' })
  status!: KnowledgeDocumentStatus;

  @Prop({ type: String, required: true, enum: KNOWLEDGE_SENSITIVITIES, default: 'internal' })
  sensitivity!: KnowledgeSensitivity;

  @Prop({ type: [String], required: true, default: [] })
  tags!: string[];

  @Prop({ type: Number, required: true, min: 0 })
  size_bytes!: number;

  @Prop({ type: Date, default: null })
  last_synced_at!: Date | null;

  @Prop({ type: String, default: null })
  error!: string | null;

  created_at!: Date;
  updated_at!: Date;
  version!: number;
}

export const KnowledgeDocumentSchema = SchemaFactory.createForClass(KnowledgeDocumentSchemaModel);
KnowledgeDocumentSchema.index({ workspace_id: 1, external_id: 1 }, { unique: true });
KnowledgeDocumentSchema.index({ workspace_id: 1, status: 1, updated_at: -1 });
