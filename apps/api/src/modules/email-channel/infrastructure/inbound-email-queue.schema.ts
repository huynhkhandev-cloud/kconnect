import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Types } from 'mongoose';

@Schema({
  collection: 'inbound_email_queue',
  timestamps: { createdAt: 'created_at', updatedAt: 'updated_at' },
  versionKey: 'version',
})
export class InboundEmail {
  @Prop({ type: Types.ObjectId, required: true })
  workspace_id!: Types.ObjectId;

  @Prop({ type: Types.ObjectId, required: true })
  channel_id!: Types.ObjectId;

  @Prop({ type: String, required: true })
  message_key!: string;

  @Prop({ type: String, required: true })
  ciphertext!: string;

  @Prop({ type: Date, required: true })
  expires_at!: Date;
}
export const InboundEmailSchema = SchemaFactory.createForClass(InboundEmail);
InboundEmailSchema.index(
  { workspace_id: 1, message_key: 1 },
  { unique: true, name: 'uq_ws_parked_mail' },
);
InboundEmailSchema.index({ expires_at: 1 }, { expireAfterSeconds: 0, name: 'ttl_parked_mail' });
InboundEmailSchema.index({ workspace_id: 1, expires_at: 1 }, { name: 'idx_ws_pending_mail' });
