import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Schema as MongooseSchema, Types } from 'mongoose';

@Schema({ _id: false })
export class AuditLogChangesDocument {
  @Prop({ type: MongooseSchema.Types.Mixed, default: null })
  before!: Record<string, unknown> | null;

  @Prop({ type: MongooseSchema.Types.Mixed, default: null })
  after!: Record<string, unknown> | null;
}

@Schema({
  collection: 'audit_logs',
  timestamps: { createdAt: 'created_at', updatedAt: false },
  versionKey: 'version',
})
export class AuditLogDocument {
  _id!: Types.ObjectId;

  @Prop({ type: String, enum: ['user', 'system', 'contact', 'platform'], required: true })
  actor_type!: 'user' | 'system' | 'contact' | 'platform';

  @Prop({ type: MongooseSchema.Types.ObjectId, default: null })
  actor_id!: Types.ObjectId | null;

  @Prop({ type: String, required: true })
  action!: string;

  @Prop({ type: String, required: true })
  entity_type!: string;

  @Prop({ type: String, default: null })
  entity_id!: string | null;

  @Prop({ type: AuditLogChangesDocument, default: () => ({ before: null, after: null }) })
  changes!: AuditLogChangesDocument;

  @Prop({ type: String, default: null })
  ip!: string | null;

  @Prop({ type: String, default: null })
  user_agent!: string | null;

  @Prop({ type: String, default: null })
  request_id!: string | null;

  created_at!: Date;
  version!: number;
}

export type HydratedAuditLogDocument = HydratedDocument<AuditLogDocument>;

export const AuditLogSchema = SchemaFactory.createForClass(AuditLogDocument);

AuditLogSchema.index(
  { entity_type: 1, entity_id: 1, created_at: -1 },
  { name: 'idx_audit_logs_entity_type_entity_id_created_at' },
);
AuditLogSchema.index(
  { actor_id: 1, created_at: -1 },
  { name: 'idx_audit_logs_actor_id_created_at' },
);
