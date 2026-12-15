import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import type {
  ConditionMatchMode,
  ConditionOperator,
  SlaTargetsByPriorityDto,
  TicketStatus,
} from '@kconnect/shared';
import { HydratedDocument, Schema as MongooseSchema, Types } from 'mongoose';

export type SlaPolicyDocument = HydratedDocument<SlaPolicy>;

@Schema({ _id: false })
export class SlaConditionItemSubdoc {
  @Prop({ type: String, required: true })
  field!: string;

  @Prop({ type: String, required: true })
  operator!: ConditionOperator;

  @Prop({ type: MongooseSchema.Types.Mixed, default: undefined })
  value?: unknown;
}

@Schema({ _id: false })
export class SlaConditionGroupSubdoc {
  @Prop({ type: String, required: true, enum: ['all', 'any'], default: 'all' })
  match!: ConditionMatchMode;

  @Prop({ type: [SlaConditionItemSubdoc], default: [] })
  items!: SlaConditionItemSubdoc[];
}

@Schema({
  collection: 'sla_policies',
  timestamps: { createdAt: 'created_at', updatedAt: 'updated_at' },
  versionKey: 'version',
})
export class SlaPolicy {
  @Prop({ type: String, required: true, trim: true })
  name!: string;

  @Prop({ type: Boolean, default: false })
  is_default!: boolean;

  @Prop({ type: Boolean, default: true })
  is_active!: boolean;

  @Prop({ type: SlaConditionGroupSubdoc, default: null })
  conditions!: SlaConditionGroupSubdoc | null;

  @Prop({ type: MongooseSchema.Types.Mixed, required: true })
  targets!: SlaTargetsByPriorityDto;

  @Prop({ type: Boolean, default: true })
  business_hours_only!: boolean;

  @Prop({ type: Types.ObjectId, default: null })
  business_hours_id!: Types.ObjectId | null;

  @Prop({ type: Number, default: 80 })
  at_risk_threshold_percent!: number;

  @Prop({ type: [String], default: ['pending'] })
  pause_on_statuses!: TicketStatus[];

  created_at!: Date;
  updated_at!: Date;
}

export const SlaPolicySchema = SchemaFactory.createForClass(SlaPolicy);

SlaPolicySchema.index({ is_active: 1, is_default: -1 }, { name: 'idx_sla_policies_is_active' });
