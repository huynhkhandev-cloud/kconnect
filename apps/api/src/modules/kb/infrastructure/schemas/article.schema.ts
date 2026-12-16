import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import {
  KB_ARTICLE_STATUSES,
  SUPPORTED_LOCALES,
  type KbArticleStatus,
  type SupportedLocale,
} from '@kconnect/shared';
import { HydratedDocument, Schema as MongooseSchema, Types } from 'mongoose';

@Schema({
  collection: 'articles',
  timestamps: { createdAt: 'created_at', updatedAt: 'updated_at' },
  versionKey: 'version',
})
export class ArticleDocument {
  _id!: Types.ObjectId;

  @Prop({ type: String, required: true, trim: true })
  title!: string;

  @Prop({ type: String, required: true, trim: true, lowercase: true })
  slug!: string;

  @Prop({ type: String, default: '' })
  excerpt!: string;

  @Prop({ type: String, required: true })
  body_markdown!: string;

  @Prop({ type: MongooseSchema.Types.ObjectId, default: null, ref: 'article_categories' })
  category_id!: Types.ObjectId | null;

  @Prop({ type: String, enum: KB_ARTICLE_STATUSES, default: 'draft' })
  status!: KbArticleStatus;

  @Prop({ type: String, enum: SUPPORTED_LOCALES, default: 'vi' })
  locale!: SupportedLocale;

  @Prop({ type: [String], default: [] })
  tags!: string[];

  @Prop({ type: MongooseSchema.Types.ObjectId, default: null, ref: 'users' })
  author_id!: Types.ObjectId | null;

  @Prop({ type: Number, default: 0, min: 0 })
  view_count!: number;

  @Prop({ type: Number, default: 0, min: 0 })
  helpful_yes!: number;

  @Prop({ type: Number, default: 0, min: 0 })
  helpful_no!: number;

  @Prop({ type: Date, default: null })
  published_at!: Date | null;

  created_at!: Date;
  updated_at!: Date;
  version!: number;
}

export type HydratedArticleDocument = HydratedDocument<ArticleDocument>;

export const ArticleSchema = SchemaFactory.createForClass(ArticleDocument);

ArticleSchema.index({ workspace_id: 1, slug: 1 }, { name: 'uq_ws_articles_slug', unique: true });
ArticleSchema.index(
  { status: 1, category_id: 1, updated_at: -1 },
  { name: 'idx_articles_status_category_updated' },
);
ArticleSchema.index(
  { title: 'text', excerpt: 'text', body_markdown: 'text' },
  { name: 'idx_articles_fulltext' },
);
