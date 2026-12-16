import { PLATFORM_ROLES, type PlatformRole } from '@kconnect/shared';
import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Schema as MongooseSchema, Types } from 'mongoose';

@Schema({
  collection: 'refresh_tokens',
  timestamps: { createdAt: 'created_at', updatedAt: 'updated_at' },
  versionKey: 'version',
})
export class RefreshTokenDocument {
  _id!: Types.ObjectId;

  @Prop({ type: String })
  session_version?: string;

  @Prop({ type: MongooseSchema.Types.ObjectId, required: true, ref: 'users' })
  user_id!: Types.ObjectId;

  @Prop({ type: MongooseSchema.Types.ObjectId, default: null, ref: 'workspaces' })
  workspace_id!: Types.ObjectId | null;

  @Prop({ type: String, required: true })
  family_id!: string;

  @Prop({ type: String, enum: PLATFORM_ROLES, default: null })
  platform_role!: PlatformRole | null;

  @Prop({ type: String, required: true })
  token_hash!: string;

  @Prop({ type: Date, required: true })
  expires_at!: Date;

  @Prop({ type: Date, default: null })
  used_at!: Date | null;

  @Prop({ type: Date, default: null })
  revoked_at!: Date | null;

  @Prop({ type: String, default: null })
  user_agent!: string | null;

  @Prop({ type: String, default: null })
  ip!: string | null;

  created_at!: Date;
  updated_at!: Date;
  version!: number;
}

export type HydratedRefreshTokenDocument = HydratedDocument<RefreshTokenDocument>;

export const RefreshTokenSchema = SchemaFactory.createForClass(RefreshTokenDocument);

RefreshTokenSchema.index({ token_hash: 1 }, { name: 'uq_refresh_tokens_token_hash', unique: true });
RefreshTokenSchema.index({ user_id: 1 }, { name: 'idx_refresh_tokens_user_id' });
RefreshTokenSchema.index({ family_id: 1 }, { name: 'idx_refresh_tokens_family_id' });
RefreshTokenSchema.index(
  { expires_at: 1 },
  { name: 'idx_refresh_tokens_expires_at', expireAfterSeconds: 0 },
);
