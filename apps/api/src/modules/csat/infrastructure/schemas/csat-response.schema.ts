import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Schema as MongooseSchema, Types } from 'mongoose';

@Schema({
  collection: 'csat_responses',
  timestamps: { createdAt: 'created_at', updatedAt: 'updated_at' },
  versionKey: 'version',
})
export class CsatResponseDocument {
  _id!: Types.ObjectId;

  @Prop({ type: MongooseSchema.Types.ObjectId, required: true, ref: 'tickets' })
  ticket_id!: Types.ObjectId;

  @Prop({ type: MongooseSchema.Types.ObjectId, required: true, ref: 'contacts' })
  contact_id!: Types.ObjectId;

  @Prop({ type: MongooseSchema.Types.ObjectId, default: null, ref: 'users' })
  agent_id!: Types.ObjectId | null;

  @Prop({ type: MongooseSchema.Types.ObjectId, default: null, ref: 'teams' })
  team_id!: Types.ObjectId | null;

  @Prop({ type: Number, required: true, min: 1, max: 5 })
  rating!: number;

  @Prop({ type: String, default: null })
  comment!: string | null;

  @Prop({ type: Date, required: true })
  submitted_at!: Date;

  created_at!: Date;
  updated_at!: Date;
  version!: number;
}

export type HydratedCsatResponseDocument = HydratedDocument<CsatResponseDocument>;

export const CsatResponseSchema = SchemaFactory.createForClass(CsatResponseDocument);

CsatResponseSchema.index({ ticket_id: 1 }, { name: 'uq_csat_responses_ticket_id', unique: true });
CsatResponseSchema.index(
  { agent_id: 1, submitted_at: -1 },
  { name: 'idx_csat_responses_agent_id_submitted_at' },
);
CsatResponseSchema.index(
  { team_id: 1, submitted_at: -1 },
  { name: 'idx_csat_responses_team_id_submitted_at' },
);
CsatResponseSchema.index(
  { submitted_at: -1, team_id: 1 },
  { name: 'idx_csat_responses_submitted_at_team_id' },
);
