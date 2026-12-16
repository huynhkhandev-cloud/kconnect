import type { WorkspaceSupportPolicy } from '../../domain/workspace.entity';
import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types } from 'mongoose';

@Schema({ _id: false })
export class WorkspaceBillingProfileDocument {
  @Prop({ type: String, default: null })
  company_name!: string | null;

  @Prop({ type: String, default: null })
  tax_code!: string | null;

  @Prop({ type: String, default: null })
  address!: string | null;

  @Prop({ type: String, default: null })
  invoice_email!: string | null;
}

@Schema({
  collection: 'workspaces',
  timestamps: { createdAt: 'created_at', updatedAt: 'updated_at' },
  versionKey: 'version',
})
export class WorkspaceDocument {
  _id!: Types.ObjectId;

  @Prop({ type: String, required: true, trim: true })
  name!: string;

  @Prop({ type: String, required: true, trim: true, lowercase: true })
  slug!: string;

  @Prop({
    type: String,
    enum: ['active', 'trialing', 'past_due', 'suspended', 'deleted'],
    default: 'active',
  })
  status!: 'active' | 'trialing' | 'past_due' | 'suspended' | 'deleted';

  @Prop({ type: Types.ObjectId, required: true, ref: 'users' })
  owner_user_id!: Types.ObjectId;

  @Prop({ type: Types.ObjectId, default: null, ref: 'plans' })
  plan_id!: Types.ObjectId | null;

  @Prop({ type: Types.ObjectId, default: null, ref: 'subscriptions' })
  subscription_id!: Types.ObjectId | null;

  @Prop({ type: String, enum: ['vi', 'en'], default: 'vi' })
  locale!: 'vi' | 'en';

  @Prop({ type: String, default: 'Asia/Ho_Chi_Minh' })
  time_zone!: string;

  @Prop({
    type: WorkspaceBillingProfileDocument,
    default: () => ({ company_name: null, tax_code: null, address: null, invoice_email: null }),
  })
  billing_profile!: WorkspaceBillingProfileDocument;

  @Prop({ type: String, required: true })
  storage_prefix!: string;

  @Prop({ type: Number, default: 0, min: 0 })
  storage_bytes!: number;

  @Prop({ type: Number, default: 0, min: 0 })
  credit_balance!: number;

  @Prop({ type: String, default: null })
  suspended_reason!: string | null;

  @Prop({ type: Date, default: null })
  suspended_at!: Date | null;

  @Prop({ type: Date, default: null })
  deleted_at!: Date | null;

  @Prop({ type: Date, default: null })
  purge_after!: Date | null;

  @Prop({ type: Number, default: 1, min: 1 })
  settings_version!: number;

  @Prop({ type: Object, default: () => ({}) })
  support_policy!: WorkspaceSupportPolicy;

  @Prop({ type: Date, default: null })
  last_login_at!: Date | null;

  @Prop({ type: Date, default: null })
  archived_at!: Date | null;

  @Prop({ type: Date, default: null })
  inactivity_warning_at!: Date | null;

  @Prop({ type: Date, default: null })
  inactivity_reminder_at!: Date | null;

  @Prop({ type: Date, default: null })
  inactivity_reset_at!: Date | null;

  @Prop({ type: Date, default: null })
  purge_started_at!: Date | null;

  created_at!: Date;
  updated_at!: Date;
  version!: number;
}

export type HydratedWorkspaceDocument = HydratedDocument<WorkspaceDocument>;

export const WorkspaceSchema = SchemaFactory.createForClass(WorkspaceDocument);

WorkspaceSchema.index({ slug: 1 }, { name: 'uq_workspaces_slug', unique: true });
WorkspaceSchema.index({ status: 1, updated_at: -1 }, { name: 'idx_workspaces_status_updated_at' });
WorkspaceSchema.index({ owner_user_id: 1 }, { name: 'idx_workspaces_owner_user_id' });

WorkspaceSchema.index({ status: 1, purge_after: 1 });
WorkspaceSchema.index({ status: 1, last_login_at: 1, created_at: 1 });
