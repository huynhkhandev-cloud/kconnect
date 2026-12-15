import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Schema as MongooseSchema, Types } from 'mongoose';

@Schema({
  collection: 'password_resets',
  timestamps: { createdAt: 'created_at', updatedAt: 'updated_at' },
  versionKey: 'version',
})
export class PasswordResetDocument {
  _id!: Types.ObjectId;

  @Prop({ type: MongooseSchema.Types.ObjectId, required: true, ref: 'users' })
  user_id!: Types.ObjectId;

  @Prop({ type: String, required: true })
  token_hash!: string;

  @Prop({ type: String, enum: ['reset', 'invite', 'verify_email'], required: true })
  type!: 'reset' | 'invite' | 'verify_email';

  @Prop({ type: Date, required: true })
  expires_at!: Date;

  @Prop({ type: Date, default: null })
  used_at!: Date | null;

  created_at!: Date;
  updated_at!: Date;
  version!: number;
}

export type HydratedPasswordResetDocument = HydratedDocument<PasswordResetDocument>;

export const PasswordResetSchema = SchemaFactory.createForClass(PasswordResetDocument);

PasswordResetSchema.index(
  { token_hash: 1 },
  { name: 'uq_password_resets_token_hash', unique: true },
);
PasswordResetSchema.index({ user_id: 1, type: 1 }, { name: 'idx_password_resets_user_id_type' });
PasswordResetSchema.index(
  { expires_at: 1 },
  { name: 'idx_password_resets_expires_at', expireAfterSeconds: 0 },
);
