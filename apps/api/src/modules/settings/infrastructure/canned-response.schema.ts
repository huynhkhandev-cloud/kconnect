import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types } from 'mongoose';
import { CANNED_RESPONSE_SCOPES, type CannedResponseScope } from '@kconnect/shared';

export type CannedResponseDocument = HydratedDocument<CannedResponse>;

@Schema({
  collection: 'canned_responses',
  timestamps: { createdAt: 'created_at', updatedAt: 'updated_at' },
  versionKey: 'version',
})
export class CannedResponse {
  @Prop({ type: String, required: true, trim: true, lowercase: true })
  shortcut!: string;

  @Prop({ type: String, required: true, trim: true })
  title!: string;

  @Prop({ type: String, required: true })
  content!: string;

  @Prop({ type: String, enum: CANNED_RESPONSE_SCOPES, required: true })
  scope!: CannedResponseScope;

  @Prop({ type: Types.ObjectId, default: null })
  team_id!: Types.ObjectId | null;

  @Prop({ type: Types.ObjectId, default: null })
  owner_id!: Types.ObjectId | null;

  @Prop({ type: String, required: true })
  owner_key!: string;

  @Prop({ type: Boolean, default: true })
  is_active!: boolean;

  created_at!: Date;
  updated_at!: Date;
}

export const CannedResponseSchema = SchemaFactory.createForClass(CannedResponse);

CannedResponseSchema.index(
  { scope: 1, team_id: 1 },
  { name: 'idx_canned_responses_scope_team_id' },
);
CannedResponseSchema.index(
  { workspace_id: 1, scope: 1, owner_key: 1, shortcut: 1 },
  { name: 'uq_ws_canned_responses_scope_owner_shortcut', unique: true },
);
