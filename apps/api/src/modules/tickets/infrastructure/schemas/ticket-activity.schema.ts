import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Schema as MongooseSchema, Types } from 'mongoose';

@Schema({
  collection: 'ticket_activities',
  timestamps: { createdAt: 'created_at', updatedAt: false },
  versionKey: 'version',
})
export class TicketActivityDocument {
  _id!: Types.ObjectId;

  @Prop({ type: MongooseSchema.Types.ObjectId, required: true, ref: 'tickets' })
  ticket_id!: Types.ObjectId;

  @Prop({
    type: String,
    enum: [
      'created',
      'status_changed',
      'priority_changed',
      'assigned',
      'transferred',
      'category_changed',
      'tag_added',
      'tag_removed',
      'sla_at_risk',
      'sla_breached',
      'escalated',
      'merged',
      'rule_applied',
      'reopened',
    ],
    required: true,
  })
  type!:
    | 'created'
    | 'status_changed'
    | 'priority_changed'
    | 'assigned'
    | 'transferred'
    | 'category_changed'
    | 'tag_added'
    | 'tag_removed'
    | 'sla_at_risk'
    | 'sla_breached'
    | 'escalated'
    | 'merged'
    | 'rule_applied'
    | 'reopened';

  @Prop({
    type: String,
    enum: ['user', 'contact', 'system', 'automation'],
    required: true,
  })
  actor_type!: 'user' | 'contact' | 'system' | 'automation';

  @Prop({ type: MongooseSchema.Types.ObjectId, default: null })
  actor_id!: Types.ObjectId | null;

  @Prop({ type: MongooseSchema.Types.Mixed, default: () => ({}) })
  payload!: Record<string, unknown>;

  created_at!: Date;
  version!: number;
}

export type HydratedTicketActivityDocument = HydratedDocument<TicketActivityDocument>;

export const TicketActivitySchema = SchemaFactory.createForClass(TicketActivityDocument);

TicketActivitySchema.index(
  { ticket_id: 1, created_at: 1 },
  { name: 'idx_ticket_activities_ticket_id_created_at' },
);
