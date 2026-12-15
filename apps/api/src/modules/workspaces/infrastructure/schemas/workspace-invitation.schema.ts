import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types } from 'mongoose';

@Schema({
  collection: 'workspace_invitations',
  timestamps: { createdAt: 'created_at', updatedAt: 'updated_at' },
  versionKey: 'version',
})
export class WorkspaceInvitationDocument {
  _id!: Types.ObjectId;

  @Prop({ type: Types.ObjectId, required: true, ref: 'workspaces' })
  workspace_id!: Types.ObjectId;

  @Prop({ type: String, required: true, trim: true, lowercase: true })
  email!: string;

  @Prop({
    type: String,
    enum: ['owner', 'admin', 'manager', 'agent'],
    default: 'agent',
  })
  role!: 'owner' | 'admin' | 'manager' | 'agent';

  @Prop({ type: String, required: true })
  token_hash!: string;

  @Prop({ type: Types.ObjectId, required: true, ref: 'users' })
  invited_by!: Types.ObjectId;

  @Prop({ type: Date, required: true })
  expires_at!: Date;

  @Prop({ type: Date, default: null })
  accepted_at!: Date | null;

  created_at!: Date;
  updated_at!: Date;
  version!: number;
}

export type HydratedWorkspaceInvitationDocument = HydratedDocument<WorkspaceInvitationDocument>;

export const WorkspaceInvitationSchema = SchemaFactory.createForClass(WorkspaceInvitationDocument);

WorkspaceInvitationSchema.index(
  { token_hash: 1 },
  { name: 'uq_workspace_invitations_token_hash', unique: true },
);
WorkspaceInvitationSchema.index(
  { workspace_id: 1, email: 1 },
  {
    name: 'uq_workspace_invitations_pending_email',
    unique: true,
    partialFilterExpression: { accepted_at: null },
  },
);
WorkspaceInvitationSchema.index(
  { expires_at: 1 },
  { name: 'idx_workspace_invitations_expires_at_ttl', expireAfterSeconds: 604_800 },
);
