import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { API_TOKEN_SCOPES, type ApiTokenScope } from '@kconnect/shared';
import { HydratedDocument, Schema as MongooseSchema, Types } from 'mongoose';

@Schema({
  collection: 'api_tokens',
  timestamps: { createdAt: 'created_at', updatedAt: 'updated_at' },
  versionKey: 'version',
})
export class ApiTokenDocument {
  _id!: Types.ObjectId;
  workspace_id?: Types.ObjectId;

  @Prop({ type: String, required: true, trim: true })
  name!: string;

  @Prop({ type: String, required: true })
  token_prefix!: string;

  @Prop({ type: String, required: true })
  token_hash!: string;

  @Prop({ type: [String], enum: API_TOKEN_SCOPES, required: true })
  scopes!: ApiTokenScope[];

  @Prop({ type: MongooseSchema.Types.ObjectId, required: true, ref: 'users' })
  created_by_user_id!: Types.ObjectId;

  @Prop({ type: Date, default: null })
  expires_at!: Date | null;

  @Prop({ type: Date, default: null })
  revoked_at!: Date | null;

  @Prop({ type: Date, default: null })
  last_used_at!: Date | null;

  created_at!: Date;
  updated_at!: Date;
  version!: number;
}

export type HydratedApiTokenDocument = HydratedDocument<ApiTokenDocument>;

export const ApiTokenSchema = SchemaFactory.createForClass(ApiTokenDocument);

ApiTokenSchema.index({ token_hash: 1 }, { name: 'uq_api_tokens_token_hash', unique: true });
