import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import {
  AUTOMATION_RUN_STATUSES,
  AUTOMATION_TRIGGERS,
  type AutomationActionResultDto,
  type AutomationRunStatus,
  type AutomationTrigger,
} from '@kconnect/shared';
import { HydratedDocument, Schema as MongooseSchema, Types } from 'mongoose';

const THIRTY_DAYS_SECONDS = 30 * 24 * 60 * 60;

@Schema({
  collection: 'automation_runs',
  timestamps: { createdAt: 'created_at', updatedAt: 'updated_at' },
  versionKey: 'version',
})
export class AutomationRunDocument {
  _id!: Types.ObjectId;

  @Prop({ type: MongooseSchema.Types.ObjectId, required: true, ref: 'automation_rules' })
  rule_id!: Types.ObjectId;

  @Prop({ type: MongooseSchema.Types.ObjectId, required: true, ref: 'tickets' })
  ticket_id!: Types.ObjectId;

  @Prop({ type: String, enum: AUTOMATION_TRIGGERS, required: true })
  trigger!: AutomationTrigger;

  @Prop({ type: String, default: null })
  event_id!: string | null;

  @Prop({ type: String, default: null })
  chain_id!: string | null;

  @Prop({ type: String, enum: AUTOMATION_RUN_STATUSES, required: true })
  status!: AutomationRunStatus;

  @Prop({ type: [MongooseSchema.Types.Mixed], default: () => [] })
  actions_result!: AutomationActionResultDto[];

  @Prop({ type: Number, default: 0, min: 0 })
  depth!: number;

  @Prop({ type: Number, default: 0, min: 0 })
  duration_ms!: number;

  created_at!: Date;
  updated_at!: Date;
  version!: number;
}

export type HydratedAutomationRunDocument = HydratedDocument<AutomationRunDocument>;

export const AutomationRunSchema = SchemaFactory.createForClass(AutomationRunDocument);

AutomationRunSchema.index(
  { ticket_id: 1, created_at: -1 },
  { name: 'idx_automation_runs_ticket_id_created_at' },
);
AutomationRunSchema.index(
  { rule_id: 1, created_at: -1 },
  { name: 'idx_automation_runs_rule_id_created_at' },
);
AutomationRunSchema.index(
  { rule_id: 1, ticket_id: 1, event_id: 1 },
  {
    name: 'uq_automation_runs_rule_ticket_event',
    unique: true,
    partialFilterExpression: { event_id: { $type: 'string' } },
  },
);
AutomationRunSchema.index(
  { created_at: 1 },
  { name: 'idx_automation_runs_created_at_ttl', expireAfterSeconds: THIRTY_DAYS_SECONDS },
);
