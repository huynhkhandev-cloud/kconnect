import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Schema as MongooseSchema, Types } from 'mongoose';

export type AppSettingDocument = HydratedDocument<AppSetting>;

@Schema({
  collection: 'app_settings',
  timestamps: { createdAt: 'created_at', updatedAt: 'updated_at' },
  versionKey: 'version',
})
export class AppSetting {
  @Prop({ type: String, required: true, trim: true })
  key!: string;

  @Prop({ type: MongooseSchema.Types.Mixed, default: null })
  value!: unknown;

  @Prop({ type: Types.ObjectId, default: null })
  updated_by!: Types.ObjectId | null;

  created_at!: Date;
  updated_at!: Date;
}

export const AppSettingSchema = SchemaFactory.createForClass(AppSetting);

AppSettingSchema.index(
  { workspace_id: 1, key: 1 },
  { name: 'uq_ws_app_settings_key', unique: true },
);
