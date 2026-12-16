import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Schema as MongooseSchema, Types } from 'mongoose';

export type NotificationPreferenceDocument = HydratedDocument<NotificationPreference>;

@Schema({
  collection: 'notification_preferences',
  timestamps: { createdAt: 'created_at', updatedAt: 'updated_at' },
  versionKey: 'version',
})
export class NotificationPreference {
  @Prop({ type: Types.ObjectId, required: true })
  user_id!: Types.ObjectId;

  @Prop({ type: MongooseSchema.Types.Mixed, default: () => ({}) })
  preferences!: Record<string, unknown>;

  created_at!: Date;
  updated_at!: Date;
}

export const NotificationPreferenceSchema = SchemaFactory.createForClass(NotificationPreference);

NotificationPreferenceSchema.index(
  { workspace_id: 1, user_id: 1 },
  { name: 'uq_ws_notification_preferences_user_id', unique: true },
);
