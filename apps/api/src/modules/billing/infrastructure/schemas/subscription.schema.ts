import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Schema as MongooseSchema, Types } from 'mongoose';
import {
  BILLING_INTERVALS,
  SUBSCRIPTION_STATUSES,
  type BillingInterval,
  type EntitlementValue,
  type SubscriptionStatus,
} from '@kconnect/shared';

export type SubscriptionDocument = HydratedDocument<SubscriptionSchemaModel>;

@Schema({ _id: false })
export class PendingChangeSchemaModel {
  @Prop({ type: Types.ObjectId, required: true })
  plan_id!: Types.ObjectId;

  @Prop({ type: Types.ObjectId, default: null })
  price_id!: Types.ObjectId | null;

  @Prop({ type: String, required: true, enum: BILLING_INTERVALS })
  interval!: BillingInterval;

  @Prop({ type: Date, required: true })
  effective_at!: Date;
}

const PendingChangeSchema = SchemaFactory.createForClass(PendingChangeSchemaModel);

@Schema({
  collection: 'subscriptions',
  timestamps: { createdAt: 'created_at', updatedAt: 'updated_at' },
  versionKey: 'version',
})
export class SubscriptionSchemaModel {
  @Prop({ type: Types.ObjectId, required: true, unique: true })
  workspace_id!: Types.ObjectId;

  @Prop({ type: Types.ObjectId, required: true, ref: 'PlanSchemaModel', index: true })
  plan_id!: Types.ObjectId;

  @Prop({ type: Number, required: true, default: 1, min: 1 })
  plan_version!: number;

  @Prop({ type: Types.ObjectId, default: null, ref: 'PlanPriceSchemaModel' })
  price_id!: Types.ObjectId | null;

  @Prop({ type: String, required: true, enum: BILLING_INTERVALS, default: 'month' })
  interval!: BillingInterval;

  @Prop({ type: String, required: true, enum: SUBSCRIPTION_STATUSES, default: 'active' })
  status!: SubscriptionStatus;

  @Prop({ type: Date, required: true })
  current_period_start!: Date;

  @Prop({ type: Date, default: null })
  current_period_end!: Date | null;

  @Prop({ type: Date, default: null })
  trial_ends_at!: Date | null;

  @Prop({ type: Boolean, required: true, default: false })
  trial_used!: boolean;

  @Prop({ type: Boolean, required: true, default: false })
  cancel_at_period_end!: boolean;

  @Prop({ type: Date, default: null })
  cancelled_at!: Date | null;

  @Prop({ type: PendingChangeSchema, default: null })
  pending_change!: PendingChangeSchemaModel | null;

  @Prop({ type: MongooseSchema.Types.Mixed, required: true, default: {} })
  entitlement_overrides!: Record<string, EntitlementValue>;

  @Prop({ type: Date, default: null })
  override_expires_at!: Date | null;

  @Prop({ type: Types.ObjectId, default: null })
  last_invoice_id!: Types.ObjectId | null;

  @Prop({ type: Date, default: null })
  grace_ends_at!: Date | null;

  @Prop({ type: Number, required: true, default: 0, min: 0 })
  dunning_step!: number;

  @Prop({ type: Boolean, required: true, default: false })
  dunning_paused!: boolean;

  created_at!: Date;
  updated_at!: Date;
  version!: number;
}

export const SubscriptionSchema = SchemaFactory.createForClass(SubscriptionSchemaModel);
SubscriptionSchema.index({ status: 1, current_period_end: 1 });
SubscriptionSchema.index({ status: 1, grace_ends_at: 1 });
SubscriptionSchema.index({ override_expires_at: 1 });
