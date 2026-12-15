import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import {
  CLASSIFIER_PROVIDERS,
  TICKET_LANGUAGES,
  TICKET_PRIORITIES,
  TICKET_SENTIMENTS,
  TICKET_SUGGESTION_STATUSES,
  type ClassifierProvider,
  type TicketLanguage,
  type TicketPriority,
  type TicketSentiment,
  type TicketSuggestionStatus,
} from '@kconnect/shared';
import { HydratedDocument, Schema as MongooseSchema, Types } from 'mongoose';

@Schema({
  collection: 'ticket_suggestions',
  timestamps: { createdAt: 'created_at', updatedAt: 'updated_at' },
  versionKey: 'version',
})
export class TicketSuggestionDocument {
  _id!: Types.ObjectId;

  @Prop({ type: MongooseSchema.Types.ObjectId, required: true, ref: 'tickets' })
  ticket_id!: Types.ObjectId;

  @Prop({ type: String, enum: CLASSIFIER_PROVIDERS, required: true })
  provider!: ClassifierProvider;

  @Prop({ type: String, enum: TICKET_SUGGESTION_STATUSES, default: 'pending' })
  status!: TicketSuggestionStatus;

  @Prop({ type: MongooseSchema.Types.ObjectId, default: null, ref: 'categories' })
  suggested_category_id!: Types.ObjectId | null;

  @Prop({ type: String, default: null })
  suggested_category_name!: string | null;

  @Prop({ type: String, enum: TICKET_PRIORITIES, default: null })
  suggested_priority!: TicketPriority | null;

  @Prop({ type: String, enum: TICKET_SENTIMENTS, default: 'neutral' })
  sentiment!: TicketSentiment;

  @Prop({ type: String, enum: TICKET_LANGUAGES, default: 'unknown' })
  language!: TicketLanguage;

  @Prop({ type: Number, required: true, min: 0, max: 1 })
  confidence!: number;

  @Prop({ type: String, default: '' })
  rationale!: string;

  @Prop({ type: Boolean, default: false })
  auto_applied!: boolean;

  created_at!: Date;
  updated_at!: Date;
  version!: number;
}

export type HydratedTicketSuggestionDocument = HydratedDocument<TicketSuggestionDocument>;

export const TicketSuggestionSchema = SchemaFactory.createForClass(TicketSuggestionDocument);

TicketSuggestionSchema.index(
  { ticket_id: 1 },
  { name: 'uq_ticket_suggestions_ticket_id', unique: true },
);
