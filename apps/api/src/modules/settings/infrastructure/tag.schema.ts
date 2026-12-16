import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type TagDocument = HydratedDocument<Tag>;

@Schema({
  collection: 'tags',
  timestamps: { createdAt: 'created_at', updatedAt: 'updated_at' },
  versionKey: 'version',
})
export class Tag {
  @Prop({ type: String, required: true, trim: true })
  name!: string;

  @Prop({ type: String, required: true, trim: true, lowercase: true })
  slug!: string;

  @Prop({ type: String, required: true, default: '#6366f1' })
  color!: string;

  @Prop({ type: Boolean, default: true })
  is_active!: boolean;

  @Prop({ type: Date, default: null })
  deleted_at!: Date | null;

  created_at!: Date;
  updated_at!: Date;
}

export const TagSchema = SchemaFactory.createForClass(Tag);

TagSchema.index(
  { workspace_id: 1, slug: 1 },
  {
    name: 'uq_ws_tags_slug',
    unique: true,
    partialFilterExpression: { deleted_at: null },
  },
);
