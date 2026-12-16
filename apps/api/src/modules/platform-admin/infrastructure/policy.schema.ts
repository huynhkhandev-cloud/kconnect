import { Schema } from 'mongoose';

export const PolicySchema = new Schema(
  {
    _id: { type: String, required: true },
    version: { type: Number, required: true },
    value: { type: Schema.Types.Mixed, required: true },
  },
  { collection: 'platform_settings', versionKey: false },
);

export const AnnouncementSchema = new Schema(
  {
    _id: { type: String, required: true },
    version: { type: Number, required: true },
    message: { type: String, required: true },
    plan_codes: [String],
    statuses: [String],
    starts_at: { type: Date, required: true },
    ends_at: { type: Date, required: true },
  },
  { collection: 'platform_announcements', versionKey: false },
);
AnnouncementSchema.index({ ends_at: 1, starts_at: 1 });
