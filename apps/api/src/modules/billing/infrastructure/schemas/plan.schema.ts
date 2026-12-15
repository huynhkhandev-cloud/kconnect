import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Schema as MongooseSchema } from 'mongoose';
import {
  PLAN_STATUSES,
  PLAN_VISIBILITIES,
  type EntitlementValue,
  type PlanStatus,
  type PlanVisibility,
} from '@kconnect/shared';

export type PlanDocument = HydratedDocument<PlanSchemaModel>;

@Schema({ _id: false })
export class PlanVersionHistorySchemaModel {
  @Prop({ type: Number, required: true })
  plan_version!: number;

  @Prop({ type: MongooseSchema.Types.Mixed, required: true, default: {} })
  entitlements!: Record<string, EntitlementValue>;

  @Prop({ type: Date, required: true })
  saved_at!: Date;
}

const PlanVersionHistorySchema = SchemaFactory.createForClass(PlanVersionHistorySchemaModel);

@Schema({
  collection: 'plans',
  timestamps: { createdAt: 'created_at', updatedAt: 'updated_at' },
  versionKey: 'version',
})
export class PlanSchemaModel {
  @Prop({ type: String, required: true, unique: true, trim: true, lowercase: true })
  code!: string;

  @Prop({ type: String, required: true, trim: true })
  name!: string;

  @Prop({ type: String, required: true, default: '' })
  description!: string;

  @Prop({ type: String, required: true, enum: PLAN_STATUSES, default: 'draft' })
  status!: PlanStatus;

  @Prop({ type: String, required: true, enum: PLAN_VISIBILITIES, default: 'public' })
  visibility!: PlanVisibility;

  @Prop({ type: Number, required: true, default: 0, min: 0 })
  trial_days!: number;

  @Prop({ type: Boolean, required: true, default: false })
  is_default_plan!: boolean;

  @Prop({ type: Number, required: true, default: 100 })
  sort!: number;

  @Prop({ type: MongooseSchema.Types.Mixed, required: true, default: {} })
  entitlements!: Record<string, EntitlementValue>;

  @Prop({ type: Number, required: true, default: 1, min: 1 })
  plan_version!: number;

  @Prop({ type: [PlanVersionHistorySchema], required: true, default: [] })
  version_history!: PlanVersionHistorySchemaModel[];

  created_at!: Date;
  updated_at!: Date;
  version!: number;
}

export const PlanSchema = SchemaFactory.createForClass(PlanSchemaModel);
PlanSchema.index({ status: 1, visibility: 1, sort: 1 });
PlanSchema.index(
  { is_default_plan: 1 },
  { unique: true, partialFilterExpression: { is_default_plan: true } },
);
