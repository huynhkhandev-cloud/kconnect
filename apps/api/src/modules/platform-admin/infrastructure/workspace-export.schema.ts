import { Schema } from 'mongoose';

export const WorkspaceExportSchema = new Schema(
  {
    workspace_id: { type: Schema.Types.ObjectId, required: true },
    requested_by: { type: Schema.Types.ObjectId, required: true },
    status: { type: String, enum: ['queued', 'running', 'ready', 'failed'], required: true },
    created_at: { type: Date, required: true },
    claimed_at: Date,
    expires_at: Date,
    archive_ids: [Schema.Types.ObjectId],
  },
  { collection: 'workspace_exports', versionKey: false, strict: 'throw' },
);

WorkspaceExportSchema.index({ workspace_id: 1, requested_by: 1 });
WorkspaceExportSchema.index({ status: 1, created_at: 1 });
WorkspaceExportSchema.index({ expires_at: 1 });
