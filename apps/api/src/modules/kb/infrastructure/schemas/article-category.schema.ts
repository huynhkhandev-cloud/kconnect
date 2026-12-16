import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types } from 'mongoose';

@Schema({
  collection: 'article_categories',
  timestamps: { createdAt: 'created_at', updatedAt: 'updated_at' },
  versionKey: 'version',
})
export class ArticleCategoryDocument {
  _id!: Types.ObjectId;

  @Prop({ type: String, required: true, trim: true })
  name!: string;

  @Prop({ type: String, required: true, trim: true, lowercase: true })
  slug!: string;

  @Prop({ type: String, default: null })
  description!: string | null;

  @Prop({ type: Number, default: 0 })
  sort_order!: number;

  created_at!: Date;
  updated_at!: Date;
  version!: number;
}

export type HydratedArticleCategoryDocument = HydratedDocument<ArticleCategoryDocument>;

export const ArticleCategorySchema = SchemaFactory.createForClass(ArticleCategoryDocument);

ArticleCategorySchema.index(
  { workspace_id: 1, slug: 1 },
  { name: 'uq_ws_article_categories_slug', unique: true },
);
