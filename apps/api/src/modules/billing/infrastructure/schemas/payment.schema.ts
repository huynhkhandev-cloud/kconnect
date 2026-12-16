import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types } from 'mongoose';
import {
  PAYMENT_DIRECTIONS,
  PAYMENT_METHODS,
  type PaymentDirection,
  type PaymentMethod,
} from '@kconnect/shared';

export type PaymentDocument = HydratedDocument<PaymentSchemaModel>;

@Schema({
  collection: 'payments',
  timestamps: { createdAt: 'created_at', updatedAt: 'updated_at' },
  versionKey: 'version',
})
export class PaymentSchemaModel {
  @Prop({ type: Types.ObjectId, required: true, index: true })
  workspace_id!: Types.ObjectId;

  @Prop({ type: Types.ObjectId, required: true, index: true })
  invoice_id!: Types.ObjectId;

  @Prop({ type: Types.ObjectId, default: null, index: true })
  transaction_id!: Types.ObjectId | null;

  @Prop({ type: Number, required: true, min: 0 })
  amount!: number;

  @Prop({ type: String, required: true, enum: PAYMENT_DIRECTIONS, default: 'in' })
  direction!: PaymentDirection;

  @Prop({ type: String, required: true, enum: PAYMENT_METHODS, default: 'sepay_bank_transfer' })
  method!: PaymentMethod;

  @Prop({ type: Date, required: true })
  paid_at!: Date;

  @Prop({ type: Types.ObjectId, default: null })
  recorded_by!: Types.ObjectId | null;

  @Prop({ type: String, default: null })
  note!: string | null;

  created_at!: Date;
  updated_at!: Date;
  version!: number;
}

export const PaymentSchema = SchemaFactory.createForClass(PaymentSchemaModel);
PaymentSchema.index({ workspace_id: 1, paid_at: -1 });
