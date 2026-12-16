import { Schema } from 'mongoose';

export const SupportSessionSchema = new Schema(
  {
    _id: { type: String, required: true },
    workspace_id: { type: Schema.Types.ObjectId, required: true },
    actor_user_id: { type: String, required: true },
    platform_role: { type: String, enum: ['support', 'super_admin'], required: true },
    family_hash: { type: String, required: true },
    mode: { type: String, enum: ['read_only', 'elevated'], required: true },
    reason: { type: String, required: true },
    ticket_ref: String,
    version: { type: Number, required: true },
    started_at: { type: Date, required: true },
    expires_at: { type: Date, required: true },
    ended_at: { type: Date, default: null },
  },
  { collection: 'support_sessions', versionKey: false, strict: 'throw' },
);
SupportSessionSchema.index({ workspace_id: 1 });
SupportSessionSchema.index({ expires_at: 1 }, { expireAfterSeconds: 0 });
