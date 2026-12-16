import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types } from 'mongoose';

export type CategoryDocument = HydratedDocument<Category>;

@Schema({
  collection: 'categories',
  timestamps: { createdAt: 'created_at', updatedAt: 'updated_at' },
  versionKey: 'version',
})
export class Category {
  @Prop({ type: String, required: true, trim: true })
  name!: string;

  @Prop({ type: String, required: true, trim: true, lowercase: true })
  slug!: string;

  @Prop({ type: Types.ObjectId, default: null })
  parent_id!: Types.ObjectId | null;

  @Prop({ type: Number, required: true, min: 1, max: 3, default: 1 })
  depth!: number;

  @Prop({ type: Types.ObjectId, default: null })
  default_team_id!: Types.ObjectId | null;

  @Prop({ type: Number, default: 0 })
  position!: number;

  @Prop({ type: Boolean, default: true })
  is_active!: boolean;

  @Prop({ type: Date, default: null })
  deleted_at!: Date | null;

  created_at!: Date;
  updated_at!: Date;
}

export const CategorySchema = SchemaFactory.createForClass(Category);

CategorySchema.index(
  { workspace_id: 1, parent_id: 1, slug: 1 },
  {
    name: 'uq_ws_categories_parent_id_slug',
    unique: true,
    partialFilterExpression: { deleted_at: null },
  },
);
CategorySchema.index({ parent_id: 1, position: 1 }, { name: 'idx_categories_parent_id' });
