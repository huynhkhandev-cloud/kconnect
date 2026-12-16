import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Schema as MongooseSchema, Types } from 'mongoose';

export const OUTBOX_STATUSES = ['pending', 'published', 'failed'] as const;
export type OutboxStatus = (typeof OUTBOX_STATUSES)[number];

@Schema({
  collection: 'domain_event_outbox',
  timestamps: { createdAt: 'created_at', updatedAt: 'updated_at' },
  versionKey: 'version',
})
export class DomainEventOutboxDocument {
  _id!: Types.ObjectId;

  @Prop({ type: String, required: true, trim: true })
  event_id!: string;

  @Prop({ type: String, required: true, trim: true })
  event_name!: string;

  @Prop({ type: MongooseSchema.Types.Mixed, default: {} })
  payload!: Record<string, unknown>;

  @Prop({ type: String, enum: OUTBOX_STATUSES, default: 'pending' })
  status!: OutboxStatus;

  @Prop({ type: Number, default: 0, min: 0 })
  attempts!: number;

  @Prop({ type: Number, default: 5, min: 1 })
  max_attempts!: number;

  @Prop({ type: Date, default: () => new Date() })
  next_attempt_at!: Date;

  @Prop({ type: Date, default: null })
  published_at!: Date | null;

  @Prop({ type: String, default: null })
  last_error!: string | null;

  created_at!: Date;
  updated_at!: Date;
  version!: number;
}

export type HydratedDomainEventOutboxDocument = HydratedDocument<DomainEventOutboxDocument>;

export const DomainEventOutboxSchema = SchemaFactory.createForClass(DomainEventOutboxDocument);

DomainEventOutboxSchema.index(
  { workspace_id: 1, event_id: 1 },
  { name: 'uq_ws_domain_event_outbox_event_id', unique: true },
);
DomainEventOutboxSchema.index(
  { status: 1, next_attempt_at: 1 },
  { name: 'idx_domain_event_outbox_pending_due' },
);
DomainEventOutboxSchema.index(
  { published_at: 1 },
  { name: 'ttl_domain_event_outbox_published_14d', expireAfterSeconds: 14 * 86_400 },
);
