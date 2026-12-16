import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types } from 'mongoose';

@Schema({ _id: false })
export class TwoFactorDocument {
  @Prop({ type: Boolean, default: false })
  is_enabled!: boolean;

  @Prop({ type: String, default: null })
  secret_encrypted!: string | null;

  @Prop({ type: [String], default: [] })
  recovery_code_hashes!: string[];
}

@Schema({
  collection: 'users',
  timestamps: { createdAt: 'created_at', updatedAt: 'updated_at' },
  versionKey: 'version',
})
export class UserDocument {
  _id!: Types.ObjectId;

  @Prop({ type: String })
  session_version?: string;

  @Prop({ type: String, required: true, trim: true, lowercase: true })
  email!: string;

  @Prop({ type: String, default: null })
  password_hash!: string | null;

  @Prop({ type: String, required: true, trim: true })
  full_name!: string;

  @Prop({ type: String, default: null })
  avatar_url!: string | null;

  @Prop({ type: String, enum: ['admin', 'manager', 'agent'], required: true })
  role!: 'admin' | 'manager' | 'agent';

  @Prop({ type: String, enum: ['invited', 'active', 'disabled'], default: 'invited' })
  status!: 'invited' | 'active' | 'disabled';

  @Prop({ type: String, enum: ['online', 'busy', 'offline'], default: 'offline' })
  availability!: 'online' | 'busy' | 'offline';

  @Prop({ type: Date, default: () => new Date() })
  availability_changed_at!: Date;

  @Prop({ type: Number, default: 5, min: 0 })
  max_concurrent_tickets!: number;

  @Prop({ type: Number, default: 0, min: 0 })
  open_ticket_count!: number;

  @Prop({ type: Date, default: null })
  last_assigned_at!: Date | null;

  @Prop({ type: [String], default: [] })
  skills!: string[];

  @Prop({ type: [String], default: [] })
  languages!: string[];

  @Prop({ type: String, enum: ['vi', 'en'], default: 'vi' })
  locale!: 'vi' | 'en';

  @Prop({ type: String, default: 'Asia/Ho_Chi_Minh' })
  time_zone!: string;

  @Prop({
    type: TwoFactorDocument,
    default: () => ({ is_enabled: false, secret_encrypted: null, recovery_code_hashes: [] }),
  })
  two_factor!: TwoFactorDocument;

  @Prop({ type: Number, default: 0, min: 0 })
  failed_login_count!: number;

  @Prop({ type: Date, default: null })
  locked_until!: Date | null;

  @Prop({ type: Date, default: null })
  last_login_at!: Date | null;

  @Prop({ type: Date, default: null })
  last_seen_at!: Date | null;

  @Prop({ type: String, enum: ['super_admin', 'finance', 'support'], default: null })
  platform_role!: 'super_admin' | 'finance' | 'support' | null;

  @Prop({ type: Types.ObjectId, default: null, ref: 'workspaces' })
  default_workspace_id!: Types.ObjectId | null;

  @Prop({ type: Date, default: null })
  email_verified_at!: Date | null;

  @Prop({ type: Date, default: null })
  deleted_at!: Date | null;

  created_at!: Date;
  updated_at!: Date;
  version!: number;
}

export type HydratedUserDocument = HydratedDocument<UserDocument>;

export const UserSchema = SchemaFactory.createForClass(UserDocument);

UserSchema.index(
  { email: 1 },
  {
    name: 'uq_users_email',
    unique: true,
    partialFilterExpression: { deleted_at: null },
  },
);
UserSchema.index({ email: 1, deleted_at: 1 }, { name: 'idx_users_email_deleted_at' });
UserSchema.index({ role: 1, status: 1 }, { name: 'idx_users_role_status' });
UserSchema.index({ availability: 1, status: 1 }, { name: 'idx_users_availability_status' });
UserSchema.index(
  { platform_role: 1 },
  {
    name: 'idx_users_platform_role',
    partialFilterExpression: { platform_role: { $type: 'string' } },
  },
);
