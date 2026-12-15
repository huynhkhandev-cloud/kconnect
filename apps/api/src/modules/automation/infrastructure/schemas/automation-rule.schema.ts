import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import {
  AUTOMATION_ACTION_TYPES,
  AUTOMATION_ON_ERROR,
  AUTOMATION_TRIGGERS,
  type AutomationActionType,
  type AutomationOnError,
  type AutomationTrigger,
  type ConditionGroupDto,
} from '@kconnect/shared';
import { HydratedDocument, Schema as MongooseSchema, Types } from 'mongoose';

@Schema({ _id: false })
export class AutomationActionDocument {
  @Prop({ type: String, enum: AUTOMATION_ACTION_TYPES, required: true })
  type!: AutomationActionType;

  @Prop({ type: MongooseSchema.Types.Mixed, default: () => ({}) })
  params!: Record<string, unknown>;

  @Prop({ type: String, enum: AUTOMATION_ON_ERROR, default: 'continue' })
  on_error!: AutomationOnError;
}

@Schema({
  collection: 'automation_rules',
  timestamps: { createdAt: 'created_at', updatedAt: 'updated_at' },
  versionKey: 'version',
})
export class AutomationRuleDocument {
  _id!: Types.ObjectId;

  @Prop({ type: String, required: true, trim: true })
  name!: string;

  @Prop({ type: String, default: '' })
  description!: string;

  @Prop({ type: String, enum: AUTOMATION_TRIGGERS, required: true })
  trigger!: AutomationTrigger;

  @Prop({ type: MongooseSchema.Types.Mixed, default: () => ({ match: 'all', items: [] }) })
  conditions!: ConditionGroupDto;

  @Prop({ type: [AutomationActionDocument], default: () => [] })
  actions!: AutomationActionDocument[];

  @Prop({ type: Number, default: 100 })
  position!: number;

  @Prop({ type: Boolean, default: true })
  is_active!: boolean;

  @Prop({ type: Number, default: null })
  idle_minutes!: number | null;

  @Prop({ type: Number, default: 0, min: 0 })
  run_count!: number;

  @Prop({ type: Date, default: null })
  last_run_at!: Date | null;

  @Prop({ type: Date, default: null })
  deleted_at!: Date | null;

  created_at!: Date;
  updated_at!: Date;
  version!: number;
}

export type HydratedAutomationRuleDocument = HydratedDocument<AutomationRuleDocument>;

export const AutomationRuleSchema = SchemaFactory.createForClass(AutomationRuleDocument);

AutomationRuleSchema.index(
  { trigger: 1, is_active: 1, position: 1 },
  {
    name: 'idx_automation_rules_trigger_is_active_position',
    partialFilterExpression: { deleted_at: null },
  },
);
AutomationRuleSchema.index(
  { trigger: 1, is_active: 1, deleted_at: 1, position: 1 },
  { name: 'idx_automation_rules_lookup' },
);
