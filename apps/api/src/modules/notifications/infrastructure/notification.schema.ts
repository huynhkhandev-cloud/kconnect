import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Schema as MongooseSchema, Types } from 'mongoose';
import { NOTIFICATION_TYPES, type NotificationType } from '@kconnect/shared';

export type NotificationDocument = HydratedDocument<Notification>;

const NINETY_DAYS_SECONDS = 90 * 24 * 60 * 60;

@Schema({
  collection: 'notifications',
  timestamps: { createdAt: 'created_at', updatedAt: 'updated_at' },
  versionKey: 'version',
})
export class Notification {
  @Prop({ type: Types.ObjectId, required: true })
  user_id!: Types.ObjectId;

  @Prop({ type: String, enum: NOTIFICATION_TYPES, required: true })
  type!: NotificationType;

  @Prop({ type: Types.ObjectId, default: null })
  ticket_id!: Types.ObjectId | null;

  @Prop({ type: MongooseSchema.Types.Mixed, default: {} })
  payload!: Record<string, unknown>;

  @Prop({ type: Boolean, default: false })
  is_read!: boolean;

  @Prop({ type: Date, default: null })
  read_at!: Date | null;

  created_at!: Date;
  updated_at!: Date;
}

export const NotificationSchema = SchemaFactory.createForClass(Notification);

NotificationSchema.index(
  { user_id: 1, is_read: 1, created_at: -1 },
  { name: 'idx_notifications_user_id_is_read_created_at' },
);
NotificationSchema.index(
  { created_at: 1 },
  { name: 'idx_notifications_created_at_ttl', expireAfterSeconds: NINETY_DAYS_SECONDS },
);
