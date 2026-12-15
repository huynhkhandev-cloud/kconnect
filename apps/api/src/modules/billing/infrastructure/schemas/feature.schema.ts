import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Schema as MongooseSchema } from 'mongoose';
import {
  FEATURE_TYPES,
  OVERAGE_POLICIES,
  type EntitlementValue,
  type FeatureType,
  type OveragePolicy,
} from '@kconnect/shared';

export type FeatureDocument = HydratedDocument<FeatureSchemaModel>;

@Schema({
  collection: 'features',
  timestamps: { createdAt: 'created_at', updatedAt: 'updated_at' },
  versionKey: 'version',
})
export class FeatureSchemaModel {
  @Prop({ type: String, required: true, unique: true, trim: true })
  key!: string;

  @Prop({ type: String, required: true, enum: FEATURE_TYPES })
  type!: FeatureType;

  @Prop({ type: String, default: null })
  unit!: string | null;

  @Prop({ type: String, required: true, default: '' })
  description!: string;

  @Prop({ type: MongooseSchema.Types.Mixed, required: true })
  default_value!: EntitlementValue;

  @Prop({ type: [String], default: null })
  allowed_values!: string[] | null;

  @Prop({ type: String, default: null })
  bucket_key!: string | null;

  @Prop({ type: String, required: true, enum: OVERAGE_POLICIES, default: 'block' })
  overage_policy!: OveragePolicy;

  @Prop({ type: Boolean, required: true, default: true })
  is_public!: boolean;

  @Prop({ type: Number, required: true, default: 100 })
  sort!: number;

  created_at!: Date;
  updated_at!: Date;
  version!: number;
}

export const FeatureSchema = SchemaFactory.createForClass(FeatureSchemaModel);
FeatureSchema.index({ sort: 1, key: 1 });
