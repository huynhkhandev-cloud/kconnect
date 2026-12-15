import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import type { ConditionMatchMode, ConditionOperator, TicketPriority } from '@kconnect/shared';
import { HydratedDocument, Schema as MongooseSchema, Types } from 'mongoose';

export type RoutingRuleDocument = HydratedDocument<RoutingRule>;

@Schema({ _id: false })
export class ConditionItemSubdoc {
  @Prop({ type: String, required: true })
  field!: string;

  @Prop({ type: String, required: true })
  operator!: ConditionOperator;

  @Prop({ type: MongooseSchema.Types.Mixed, default: undefined })
  value?: unknown;
}

@Schema({ _id: false })
export class ConditionGroupSubdoc {
  @Prop({ type: String, required: true, enum: ['all', 'any'], default: 'all' })
  match!: ConditionMatchMode;

  @Prop({ type: [ConditionItemSubdoc], default: [] })
  items!: ConditionItemSubdoc[];
}

@Schema({ _id: false })
export class RoutingTargetSubdoc {
  @Prop({ type: Types.ObjectId, default: null })
  team_id!: Types.ObjectId | null;

  @Prop({ type: Types.ObjectId, default: null })
  assignee_id!: Types.ObjectId | null;

  @Prop({ type: String, default: null })
  priority!: TicketPriority | null;

  @Prop({ type: Types.ObjectId, default: null })
  category_id!: Types.ObjectId | null;

  @Prop({ type: [String], default: () => [] })
  required_skills!: string[];
}

@Schema({
  collection: 'routing_rules',
  timestamps: { createdAt: 'created_at', updatedAt: 'updated_at' },
  versionKey: 'version',
})
export class RoutingRule {
  @Prop({ type: String, required: true, trim: true })
  name!: string;

  @Prop({ type: Number, required: true, default: 0 })
  position!: number;

  @Prop({ type: Boolean, default: true })
  is_active!: boolean;

  @Prop({ type: ConditionGroupSubdoc, required: true })
  conditions!: ConditionGroupSubdoc;

  @Prop({ type: RoutingTargetSubdoc, required: true })
  target!: RoutingTargetSubdoc;

  @Prop({ type: Boolean, default: true })
  stop_on_match!: boolean;

  created_at!: Date;
  updated_at!: Date;
}

export const RoutingRuleSchema = SchemaFactory.createForClass(RoutingRule);

RoutingRuleSchema.index(
  { is_active: 1, position: 1 },
  { name: 'idx_routing_rules_is_active_position' },
);
