import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types } from 'mongoose';

@Schema({
  collection: 'workspace_members',
  timestamps: { createdAt: 'created_at', updatedAt: 'updated_at' },
  versionKey: 'version',
})
export class WorkspaceMemberDocument {
  _id!: Types.ObjectId;

  @Prop({ type: Types.ObjectId, required: true, ref: 'workspaces' })
  workspace_id!: Types.ObjectId;

  @Prop({ type: Types.ObjectId, required: true, ref: 'users' })
  user_id!: Types.ObjectId;

  @Prop({
    type: String,
    enum: ['owner', 'admin', 'manager', 'agent'],
    default: 'agent',
  })
  role!: 'owner' | 'admin' | 'manager' | 'agent';

  @Prop({
    type: String,
    enum: ['active', 'disabled', 'disabled_by_plan'],
    default: 'active',
  })
  status!: 'active' | 'disabled' | 'disabled_by_plan';

  @Prop({ type: String, enum: ['online', 'busy', 'offline'], default: 'offline' })
  availability!: 'online' | 'busy' | 'offline';

  @Prop({ type: Number, default: 5, min: 0 })
  max_concurrent_tickets!: number;

  @Prop({ type: Number, default: 0, min: 0 })
  open_ticket_count!: number;

  @Prop({ type: [String], default: [] })
  skills!: string[];

  @Prop({ type: [String], default: [] })
  languages!: string[];

  @Prop({ type: Date, default: null })
  last_assigned_at!: Date | null;

  created_at!: Date;
  updated_at!: Date;
  version!: number;
}

export type HydratedWorkspaceMemberDocument = HydratedDocument<WorkspaceMemberDocument>;

export const WorkspaceMemberSchema = SchemaFactory.createForClass(WorkspaceMemberDocument);

WorkspaceMemberSchema.index(
  { workspace_id: 1, user_id: 1 },
  { name: 'uq_workspace_members_workspace_user', unique: true },
);
WorkspaceMemberSchema.index(
  { user_id: 1, status: 1 },
  { name: 'idx_workspace_members_user_status' },
);
WorkspaceMemberSchema.index(
  { workspace_id: 1, status: 1, role: 1 },
  { name: 'idx_workspace_members_workspace_status_role' },
);
