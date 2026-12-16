import { Schema } from 'mongoose';

export const AuditSchema = new Schema(
  {
    _id: { type: String, required: true },
    actor_user_id: { type: String, required: true },
    platform_role: { type: String, required: true },
    action: { type: String, required: true },
    target_type: String,
    target_id: String,
    workspace_id: String,
    reason: { type: String, required: true },
    before: Schema.Types.Mixed,
    after: Schema.Types.Mixed,
    request_id: { type: String, required: true },
    ip: String,
    user_agent: String,
    impersonation_session_id: String,
    fingerprint: String,
    created_at: { type: Date, required: true },
  },
  { collection: 'platform_audit_logs', versionKey: false, minimize: false, strict: 'throw' },
);
AuditSchema.index({ actor_user_id: 1, created_at: -1 });
AuditSchema.index({ created_at: -1, _id: -1 });

export const ElevationSchema = new Schema(
  {
    _id: { type: String, required: true },
    user_id: { type: String, required: true },
    expires_at: { type: Date, required: true },
  },
  { collection: 'platform_step_ups', versionKey: false },
);
ElevationSchema.index({ expires_at: 1 }, { expireAfterSeconds: 0 });
