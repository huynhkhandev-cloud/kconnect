import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type AddOnPackDocument = HydratedDocument<AddOnPackSchemaModel>;

@Schema({
  collection: 'add_on_packs',
  timestamps: { createdAt: 'created_at', updatedAt: 'updated_at' },
  versionKey: 'version',
})
export class AddOnPackSchemaModel {
  @Prop({ type: String, required: true, unique: true, trim: true, lowercase: true })
  code!: string;

  @Prop({ type: String, required: true, trim: true })
  name!: string;

  @Prop({ type: String, required: true, default: '' })
  description!: string;

  @Prop({ type: String, required: true, trim: true })
  bucket_key!: string;

  @Prop({ type: Number, required: true, min: 1 })
  quantity!: number;

  @Prop({ type: Number, required: true, min: 0 })
  price_amount!: number;

  @Prop({ type: String, required: true, default: 'VND' })
  currency!: 'VND';

  @Prop({ type: Number, required: true, min: 1, default: 90 })
  validity_days!: number;

  @Prop({ type: Boolean, required: true, default: true })
  is_active!: boolean;

  created_at!: Date;
  updated_at!: Date;
  version!: number;
}

export const AddOnPackSchema = SchemaFactory.createForClass(AddOnPackSchemaModel);
AddOnPackSchema.index({ is_active: 1, bucket_key: 1 });
