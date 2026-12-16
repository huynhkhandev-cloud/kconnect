import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types } from 'mongoose';
import { ATTACHMENT_UPLOADER_TYPES, type AttachmentUploaderType } from '@kconnect/shared';

export type AttachmentDocument = HydratedDocument<Attachment>;

@Schema({
  collection: 'attachments',
  timestamps: { createdAt: 'created_at', updatedAt: 'updated_at' },
  versionKey: 'version',
})
export class Attachment {
  @Prop({ type: Types.ObjectId, default: null })
  workspace_id!: Types.ObjectId | null;

  @Prop({ type: Types.ObjectId, default: null })
  ticket_id!: Types.ObjectId | null;

  @Prop({ type: Types.ObjectId, default: null })
  message_id!: Types.ObjectId | null;

  @Prop({ type: String, required: true, trim: true })
  original_name!: string;

  @Prop({ type: String, required: true })
  stored_name!: string;

  @Prop({ type: String, required: true })
  mime_type!: string;

  @Prop({ type: Number, required: true })
  size_bytes!: number;

  @Prop({ type: String, enum: ['local_disk', 's3'], default: 'local_disk' })
  storage_driver!: 'local_disk' | 's3';

  @Prop({ type: String, required: true })
  storage_path!: string;

  @Prop({ type: String, required: true })
  sha256!: string;

  @Prop({ type: String, enum: ATTACHMENT_UPLOADER_TYPES, required: true })
  uploaded_by_type!: AttachmentUploaderType;

  @Prop({ type: Types.ObjectId, required: true })
  uploaded_by_id!: Types.ObjectId;

  @Prop({ type: Boolean, default: false })
  is_scanned!: boolean;

  @Prop({ type: Date, default: null })
  deleted_at!: Date | null;

  created_at!: Date;
  updated_at!: Date;
}

export const AttachmentSchema = SchemaFactory.createForClass(Attachment);

AttachmentSchema.index({ workspace_id: 1, deleted_at: 1, size_bytes: 1 });
AttachmentSchema.index({ ticket_id: 1 }, { name: 'idx_attachments_ticket_id' });
AttachmentSchema.index({ message_id: 1 }, { name: 'idx_attachments_message_id' });
AttachmentSchema.index(
  { uploaded_by_type: 1, uploaded_by_id: 1, created_at: -1 },
  { name: 'idx_attachments_uploader_created_at' },
);
AttachmentSchema.index({ storage_path: 1 }, { name: 'idx_attachments_storage_path' });
