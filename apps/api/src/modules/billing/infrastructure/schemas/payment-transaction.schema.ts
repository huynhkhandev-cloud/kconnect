import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Schema as MongooseSchema, Types } from 'mongoose';
import {
  PAYMENT_DIRECTIONS,
  PAYMENT_TX_SOURCES,
  PAYMENT_TX_STATUSES,
  type PaymentDirection,
  type PaymentTxSource,
  type PaymentTxStatus,
} from '@kconnect/shared';

export type PaymentTransactionDocument = HydratedDocument<PaymentTransactionSchemaModel>;

@Schema({
  collection: 'payment_transactions',
  timestamps: { createdAt: 'created_at', updatedAt: 'updated_at' },
  versionKey: 'version',
})
export class PaymentTransactionSchemaModel {
  @Prop({ type: Number, required: true, unique: true })
  sepay_id!: number;

  @Prop({ type: String, required: true, trim: true })
  gateway!: string;

  @Prop({ type: String, required: true, trim: true })
  account_number!: string;

  @Prop({ type: String, default: null })
  sub_account!: string | null;

  @Prop({ type: Date, required: true })
  transaction_date!: Date;

  @Prop({ type: String, required: true, enum: PAYMENT_DIRECTIONS })
  transfer_type!: PaymentDirection;

  @Prop({ type: Number, required: true, min: 0 })
  transfer_amount!: number;

  @Prop({ type: Number, default: null })
  accumulated!: number | null;

  @Prop({ type: String, default: null })
  code!: string | null;

  @Prop({ type: String, required: true, default: '' })
  content!: string;

  @Prop({ type: String, default: null })
  reference_code!: string | null;

  @Prop({ type: String, default: null })
  description!: string | null;

  @Prop({ type: String, required: true, enum: PAYMENT_TX_SOURCES, default: 'webhook' })
  source!: PaymentTxSource;

  @Prop({ type: Boolean, required: true, default: true })
  auth_ok!: boolean;

  @Prop({ type: String, required: true, enum: PAYMENT_TX_STATUSES, default: 'received' })
  status!: PaymentTxStatus;

  @Prop({ type: Types.ObjectId, default: null, index: true })
  invoice_id!: Types.ObjectId | null;

  @Prop({ type: Types.ObjectId, default: null, index: true })
  workspace_id!: Types.ObjectId | null;

  @Prop({ type: String, enum: ['auto', 'admin'], default: null })
  matched_by!: 'auto' | 'admin' | null;

  @Prop({ type: Date, default: null })
  matched_at!: Date | null;

  @Prop({ type: Number, min: 0 })
  credited_amount?: number;

  @Prop({ type: String, default: null })
  note!: string | null;

  @Prop({ type: MongooseSchema.Types.Mixed, required: true, default: {} })
  raw!: Record<string, unknown>;

  @Prop({ type: Date, required: true })
  received_at!: Date;

  created_at!: Date;
  updated_at!: Date;
  version!: number;
}

export const PaymentTransactionSchema = SchemaFactory.createForClass(PaymentTransactionSchemaModel);
PaymentTransactionSchema.index({ status: 1, received_at: -1 });
PaymentTransactionSchema.index({ transfer_amount: 1, transaction_date: -1 });
PaymentTransactionSchema.index({ transfer_type: 1, transaction_date: 1 });
