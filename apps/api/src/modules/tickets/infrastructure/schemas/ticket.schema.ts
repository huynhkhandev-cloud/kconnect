import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Schema as MongooseSchema, Types } from 'mongoose';

@Schema({ _id: false })
export class TicketSourceMetaDocument {
  @Prop({ type: String, default: null })
  page_url!: string | null;

  @Prop({ type: String, default: null })
  referrer!: string | null;

  @Prop({ type: String, default: null })
  user_agent!: string | null;

  @Prop({ type: String, default: null })
  ip_hash!: string | null;

  @Prop({ type: String, default: null })
  country!: string | null;

  @Prop({
    type: String,
    enum: ['desktop', 'mobile', 'tablet', 'bot', 'unknown'],
    default: 'unknown',
  })
  device_type!: 'desktop' | 'mobile' | 'tablet' | 'bot' | 'unknown';

  @Prop({ type: String, default: null })
  language!: string | null;
}

@Schema({ _id: false })
export class TicketSlaDocument {
  @Prop({ type: MongooseSchema.Types.ObjectId, default: null })
  policy_id!: Types.ObjectId | null;

  @Prop({ type: Date, default: null })
  first_response_due_at!: Date | null;

  @Prop({ type: Date, default: null })
  resolution_due_at!: Date | null;

  @Prop({
    type: String,
    enum: ['none', 'ok', 'at_risk', 'breached', 'met'],
    default: 'none',
  })
  status!: 'none' | 'ok' | 'at_risk' | 'breached' | 'met';

  @Prop({ type: Date, default: null })
  paused_at!: Date | null;

  @Prop({ type: Number, default: 0, min: 0 })
  paused_total_ms!: number;

  @Prop({ type: Date, default: null })
  next_check_at!: Date | null;
}

@Schema({
  collection: 'tickets',
  timestamps: { createdAt: 'created_at', updatedAt: 'updated_at' },
  versionKey: 'version',
})
export class TicketDocument {
  _id!: Types.ObjectId;

  @Prop({ type: String, required: true, trim: true })
  code!: string;

  @Prop({ type: String, required: true, trim: true })
  subject!: string;

  @Prop({ type: MongooseSchema.Types.ObjectId, required: true, ref: 'channels' })
  channel_id!: Types.ObjectId;

  @Prop({
    type: String,
    enum: ['web_chat', 'contact_form', 'email', 'zalo', 'facebook'],
    required: true,
  })
  channel_type!: 'web_chat' | 'contact_form' | 'email' | 'zalo' | 'facebook';

  @Prop({ type: MongooseSchema.Types.ObjectId, required: true, ref: 'contacts' })
  contact_id!: Types.ObjectId;

  @Prop({
    type: String,
    enum: ['new', 'open', 'pending', 'resolved', 'closed'],
    default: 'new',
  })
  status!: 'new' | 'open' | 'pending' | 'resolved' | 'closed';

  @Prop({
    type: String,
    enum: ['low', 'normal', 'high', 'urgent'],
    default: 'normal',
  })
  priority!: 'low' | 'normal' | 'high' | 'urgent';

  @Prop({ type: MongooseSchema.Types.ObjectId, default: null })
  category_id!: Types.ObjectId | null;

  @Prop({ type: [MongooseSchema.Types.ObjectId], default: () => [] })
  tag_ids!: Types.ObjectId[];

  @Prop({ type: MongooseSchema.Types.ObjectId, default: null, ref: 'teams' })
  team_id!: Types.ObjectId | null;

  @Prop({ type: MongooseSchema.Types.ObjectId, default: null, ref: 'users' })
  assignee_id!: Types.ObjectId | null;

  @Prop({ type: Date, default: null })
  assigned_at!: Date | null;

  @Prop({ type: Date, default: null })
  queued_at!: Date | null;

  @Prop({ type: MongooseSchema.Types.Mixed, default: () => ({}) })
  custom_fields!: Record<string, unknown>;

  @Prop({
    type: TicketSourceMetaDocument,
    default: () => ({
      page_url: null,
      referrer: null,
      user_agent: null,
      ip_hash: null,
      country: null,
      device_type: 'unknown',
      language: null,
    }),
  })
  source_meta!: TicketSourceMetaDocument;

  @Prop({ type: Date, required: true })
  last_message_at!: Date;

  @Prop({ type: String, default: '' })
  last_message_preview!: string;

  @Prop({
    type: String,
    enum: ['contact', 'agent', 'bot', 'system'],
    default: 'contact',
  })
  last_message_sender_type!: 'contact' | 'agent' | 'bot' | 'system';

  @Prop({ type: Date, default: null })
  last_customer_message_at!: Date | null;

  @Prop({ type: Number, default: 0, min: 0 })
  message_count!: number;

  @Prop({ type: Number, default: 0, min: 0 })
  unread_agent_count!: number;

  @Prop({ type: Number, default: 0, min: 0 })
  unread_contact_count!: number;

  @Prop({ type: Date, default: null })
  first_response_at!: Date | null;

  @Prop({ type: Date, default: null })
  resolved_at!: Date | null;

  @Prop({ type: Date, default: null })
  closed_at!: Date | null;

  @Prop({
    type: TicketSlaDocument,
    default: () => ({
      policy_id: null,
      first_response_due_at: null,
      resolution_due_at: null,
      status: 'none',
      paused_at: null,
      paused_total_ms: 0,
      next_check_at: null,
    }),
  })
  sla!: TicketSlaDocument;

  @Prop({ type: MongooseSchema.Types.ObjectId, default: null, ref: 'tickets' })
  merged_into_ticket_id!: Types.ObjectId | null;

  @Prop({ type: MongooseSchema.Types.ObjectId, default: null, ref: 'tickets' })
  related_ticket_id!: Types.ObjectId | null;

  @Prop({ type: MongooseSchema.Types.ObjectId, default: null })
  csat_response_id!: Types.ObjectId | null;

  @Prop({ type: [MongooseSchema.Types.ObjectId], default: () => [] })
  follower_ids!: Types.ObjectId[];

  @Prop({ type: Date, default: null })
  deleted_at!: Date | null;

  created_at!: Date;
  updated_at!: Date;
  version!: number;
}

export type HydratedTicketDocument = HydratedDocument<TicketDocument>;

export const TicketSchema = SchemaFactory.createForClass(TicketDocument);

TicketSchema.index({ code: 1, deleted_at: 1 }, { name: 'idx_tickets_code_deleted_at' });
TicketSchema.index({ workspace_id: 1, code: 1 }, { name: 'uq_ws_tickets_code', unique: true });
TicketSchema.index(
  { assignee_id: 1, status: 1, last_message_at: -1, _id: -1 },
  { name: 'idx_tickets_assignee_id_status_last_message_at' },
);
TicketSchema.index(
  { team_id: 1, status: 1, last_message_at: -1, _id: -1 },
  { name: 'idx_tickets_team_id_status_last_message_at' },
);
TicketSchema.index(
  { workspace_id: 1, deleted_at: 1, last_message_at: -1, _id: -1 },
  { name: 'idx_ws_tickets_inbox_last_message' },
);
TicketSchema.index(
  { deleted_at: 1, last_message_at: -1, _id: -1 },
  { name: 'idx_tickets_deleted_at_last_message_at' },
);
TicketSchema.index(
  { deleted_at: 1, created_at: -1, _id: -1 },
  { name: 'idx_tickets_deleted_at_created_at' },
);
TicketSchema.index(
  { status: 1, queued_at: 1 },
  {
    name: 'idx_tickets_status_queued_at',
    partialFilterExpression: { queued_at: { $exists: true } },
  },
);
TicketSchema.index(
  { contact_id: 1, created_at: -1 },
  { name: 'idx_tickets_contact_id_created_at' },
);
TicketSchema.index(
  { 'sla.next_check_at': 1 },
  {
    name: 'idx_tickets_sla_next_check_at',
    partialFilterExpression: { status: { $in: ['new', 'open', 'pending'] } },
  },
);
TicketSchema.index(
  { category_id: 1, created_at: -1 },
  { name: 'idx_tickets_category_id_created_at' },
);
TicketSchema.index({ tag_ids: 1 }, { name: 'idx_tickets_tag_ids' });
TicketSchema.index(
  { deleted_at: 1, created_at: -1, team_id: 1, channel_id: 1 },
  { name: 'idx_tickets_reporting_created' },
);
TicketSchema.index(
  { deleted_at: 1, resolved_at: -1, team_id: 1, channel_id: 1 },
  { name: 'idx_tickets_reporting_resolved' },
);
TicketSchema.index(
  { subject: 'text', last_message_preview: 'text' },
  { name: 'idx_tickets_subject_preview_text' },
);
