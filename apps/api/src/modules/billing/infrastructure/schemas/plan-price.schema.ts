import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types } from 'mongoose';
import { BILLING_INTERVALS, type BillingInterval } from '@kconnect/shared';

export type PlanPriceDocument = HydratedDocument<PlanPriceSchemaModel>;

@Schema({
  collection: 'plan_prices',
  timestamps: { createdAt: 'created_at', updatedAt: 'updated_at' },
  versionKey: 'version',
})
export class PlanPriceSchemaModel {
  @Prop({ type: Types.ObjectId, required: true, ref: 'PlanSchemaModel', index: true })
  plan_id!: Types.ObjectId;

  @Prop({ type: String, required: true, enum: BILLING_INTERVALS })
  interval!: BillingInterval;

  @Prop({ type: String, required: true, default: 'VND' })
  currency!: 'VND';

  @Prop({ type: Number, required: true, min: 0 })
  amount!: number;

  @Prop({ type: Boolean, required: true, default: true })
  is_active!: boolean;

  created_at!: Date;
  updated_at!: Date;
  version!: number;
}

export const PlanPriceSchema = SchemaFactory.createForClass(PlanPriceSchemaModel);
PlanPriceSchema.index(
  { plan_id: 1, interval: 1, is_active: 1 },
  { unique: true, partialFilterExpression: { is_active: true } },
);
PlanPriceSchema.index({ plan_id: 1, created_at: -1 });
