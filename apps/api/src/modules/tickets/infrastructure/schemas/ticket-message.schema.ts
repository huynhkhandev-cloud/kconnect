import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Schema as MongooseSchema, Types } from 'mongoose';

@Schema({
  collection: 'ticket_messages',
  timestamps: { createdAt: 'created_at', updatedAt: 'updated_at' },
  versionKey: 'version',
})
export class TicketMessageDocument {
  _id!: Types.ObjectId;

  @Prop({ type: MongooseSchema.Types.ObjectId, required: true, ref: 'tickets' })
  ticket_id!: Types.ObjectId;

  @Prop({
    type: String,
    enum: ['contact', 'agent', 'bot', 'system'],
    required: true,
  })
  sender_type!: 'contact' | 'agent' | 'bot' | 'system';

  @Prop({ type: MongooseSchema.Types.ObjectId, default: null })
  sender_id!: Types.ObjectId | null;

  @Prop({
    type: String,
    enum: ['text', 'file', 'note', 'event'],
    default: 'text',
  })
  type!: 'text' | 'file' | 'note' | 'event';

  @Prop({ type: String, required: true })
  content!: string;

  @Prop({ type: String, default: null })
  content_html!: string | null;

  @Prop({ type: Boolean, default: false })
  is_internal!: boolean;

  @Prop({ type: [MongooseSchema.Types.ObjectId], default: () => [] })
  mention_user_ids!: Types.ObjectId[];

  @Prop({ type: [MongooseSchema.Types.ObjectId], default: () => [] })
  attachment_ids!: Types.ObjectId[];

  @Prop({ type: String, default: null })
  client_message_id!: string | null;

  @Prop({
    type: String,
    enum: ['sent', 'delivered', 'read', 'failed'],
    default: 'sent',
  })
  delivery_status!: 'sent' | 'delivered' | 'read' | 'failed';

  @Prop({ type: Date, default: null })
  delivered_at!: Date | null;

  @Prop({ type: Date, default: null })
  read_at!: Date | null;

  @Prop({ type: String, default: null })
  external_id!: string | null;

  @Prop({ type: MongooseSchema.Types.Mixed, default: () => ({}) })
  metadata!: Record<string, unknown>;

  @Prop({ type: Date, default: null })
  edited_at!: Date | null;

  @Prop({ type: Date, default: null })
  deleted_at!: Date | null;

  created_at!: Date;
  updated_at!: Date;
  version!: number;
}

export type HydratedTicketMessageDocument = HydratedDocument<TicketMessageDocument>;

export const TicketMessageSchema = SchemaFactory.createForClass(TicketMessageDocument);

TicketMessageSchema.index(
  { ticket_id: 1, created_at: 1, _id: 1 },
  { name: 'idx_ticket_messages_ticket_id_created_at' },
);
TicketMessageSchema.index(
  { ticket_id: 1, client_message_id: 1 },
  {
    name: 'uq_ticket_messages_ticket_id_client_message_id',
    unique: true,
    partialFilterExpression: { client_message_id: { $type: 'string' } },
  },
);
TicketMessageSchema.index(
  { external_id: 1 },
  { name: 'idx_ticket_messages_external_id', sparse: true },
);
