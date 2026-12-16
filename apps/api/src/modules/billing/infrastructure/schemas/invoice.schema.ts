import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types } from 'mongoose';
import {
  BILLING_INTERVALS,
  INVOICE_KINDS,
  INVOICE_STATUSES,
  PAYMENT_METHODS,
  type BillingInterval,
  type InvoiceKind,
  type InvoiceStatus,
  type PaymentMethod,
} from '@kconnect/shared';

export type InvoiceDocument = HydratedDocument<InvoiceSchemaModel>;

@Schema({ _id: false })
export class InvoiceLineSchemaModel {
  @Prop({ type: String, required: true })
  description!: string;

  @Prop({ type: Number, required: true, min: 1 })
  quantity!: number;

  @Prop({ type: Number, required: true })
  unit_amount!: number;

  @Prop({ type: Number, required: true })
  amount!: number;

  @Prop({ type: String, default: null })
  ref_type!: string | null;

  @Prop({ type: String, default: null })
  ref_id!: string | null;
}

const InvoiceLineSchema = SchemaFactory.createForClass(InvoiceLineSchemaModel);

@Schema({ _id: false })
export class InvoiceBillingSnapshotSchemaModel {
  @Prop({ type: String, default: null })
  company_name!: string | null;

  @Prop({ type: String, default: null })
  tax_code!: string | null;

  @Prop({ type: String, default: null })
  address!: string | null;

  @Prop({ type: String, default: null })
  invoice_email!: string | null;
}

const InvoiceBillingSnapshotSchema = SchemaFactory.createForClass(
  InvoiceBillingSnapshotSchemaModel,
);

@Schema({
  collection: 'invoices',
  timestamps: { createdAt: 'created_at', updatedAt: 'updated_at' },
  versionKey: 'version',
})
export class InvoiceSchemaModel {
  @Prop({ type: Types.ObjectId, required: true, index: true })
  workspace_id!: Types.ObjectId;

  @Prop({ type: String, required: true, unique: true, trim: true })
  number!: string;

  @Prop({ type: String, required: true, enum: INVOICE_KINDS })
  kind!: InvoiceKind;

  @Prop({ type: Types.ObjectId, default: null })
  subscription_id!: Types.ObjectId | null;

  @Prop({ type: Types.ObjectId, default: null })
  plan_id!: Types.ObjectId | null;

  @Prop({ type: Types.ObjectId, default: null })
  price_id!: Types.ObjectId | null;

  @Prop({ type: String, enum: BILLING_INTERVALS, default: null })
  interval!: BillingInterval | null;

  @Prop({ type: Types.ObjectId, default: null })
  add_on_pack_id!: Types.ObjectId | null;

  @Prop({ type: Number, default: null })
  add_on_quantity!: number | null;

  @Prop({ type: Date, default: null })
  period_start!: Date | null;

  @Prop({ type: Date, default: null })
  period_end!: Date | null;

  @Prop({ type: [InvoiceLineSchema], required: true, default: [] })
  lines!: InvoiceLineSchemaModel[];

  @Prop({ type: Number, required: true, default: 0 })
  subtotal!: number;

  @Prop({ type: Number, required: true, default: 0 })
  discount_total!: number;

  @Prop({ type: Number, required: true, default: 0 })
  credit_applied!: number;

  @Prop({ type: Number, required: true, default: 0 })
  tax_total!: number;

  @Prop({ type: Number, required: true, default: 0 })
  total!: number;

  @Prop({ type: String, required: true, default: 'VND' })
  currency!: 'VND';

  @Prop({ type: Number, required: true, default: 0 })
  amount_paid!: number;

  @Prop({ type: Number, default: 0, min: 0 })
  credited_amount!: number;

  @Prop({ type: Number, required: true, default: 0 })
  amount_remaining!: number;

  @Prop({ type: Number, required: true, default: 0 })
  overpaid_amount!: number;

  @Prop({ type: String, required: true, enum: INVOICE_STATUSES, default: 'open' })
  status!: InvoiceStatus;

  @Prop({ type: String, required: true, unique: true, trim: true })
  payment_code!: string;

  @Prop({ type: String, required: true, enum: PAYMENT_METHODS, default: 'sepay_bank_transfer' })
  payment_method!: PaymentMethod;

  @Prop({ type: Date, required: true })
  due_at!: Date;

  @Prop({ type: Date, required: true })
  expires_at!: Date;

  @Prop({ type: Date, default: null })
  paid_at!: Date | null;

  @Prop({ type: Date, default: null })
  applied_to_subscription_at!: Date | null;

  @Prop({ type: Boolean, required: true, default: false })
  is_late_payment!: boolean;

  @Prop({ type: Date, default: null })
  voided_at!: Date | null;

  @Prop({ type: String, default: null })
  void_reason!: string | null;

  @Prop({ type: InvoiceBillingSnapshotSchema, required: true, default: {} })
  billing_snapshot!: InvoiceBillingSnapshotSchemaModel;

  @Prop({ type: Types.ObjectId, default: null })
  created_by!: Types.ObjectId | null;

  created_at!: Date;
  updated_at!: Date;
  version!: number;
}

export const InvoiceSchema = SchemaFactory.createForClass(InvoiceSchemaModel);
InvoiceSchema.index({ workspace_id: 1, created_at: -1 });
InvoiceSchema.index({ status: 1, expires_at: 1 });
InvoiceSchema.index({ status: 1, applied_to_subscription_at: 1 });
