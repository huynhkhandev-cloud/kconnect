import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import type { KbArticleStatus } from '@kconnect/shared';
import { Model, trusted, Types } from 'mongoose';
import type { ArticleCategoryEntity, ArticleEntity } from '../domain/kb.entity';
import type {
  CreateArticleRecord,
  CreateCategoryRecord,
  KbRepository,
  ListArticlesFilter,
  UpdateArticleRecord,
  UpdateCategoryRecord,
} from '../domain/kb.repository';
import {
  ArticleCategoryDocument,
  type HydratedArticleCategoryDocument,
} from './schemas/article-category.schema';
import { ArticleDocument, type HydratedArticleDocument } from './schemas/article.schema';

function escapeRegexLiteral(input: string): string {
  return input.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function toCategoryEntity(doc: ArticleCategoryDocument): ArticleCategoryEntity {
  return {
    id: doc._id.toHexString(),
    name: doc.name,
    slug: doc.slug,
    description: doc.description ?? null,
    sortOrder: doc.sort_order ?? 0,
    createdAt: doc.created_at,
    updatedAt: doc.updated_at,
  };
}

function toArticleEntity(doc: ArticleDocument): ArticleEntity {
  return {
    id: doc._id.toHexString(),
    title: doc.title,
    slug: doc.slug,
    excerpt: doc.excerpt ?? '',
    bodyMarkdown: doc.body_markdown,
    categoryId: doc.category_id ? doc.category_id.toHexString() : null,
    status: doc.status,
    locale: doc.locale,
    tags: doc.tags ?? [],
    authorId: doc.author_id ? doc.author_id.toHexString() : null,
    viewCount: doc.view_count ?? 0,
    helpfulYes: doc.helpful_yes ?? 0,
    helpfulNo: doc.helpful_no ?? 0,
    publishedAt: doc.published_at ?? null,
    createdAt: doc.created_at,
    updatedAt: doc.updated_at,
  };
}

@Injectable()
export class KbMongoRepository implements KbRepository {
  constructor(
    @InjectModel(ArticleCategoryDocument.name)
    private readonly categoryModel: Model<HydratedArticleCategoryDocument>,
    @InjectModel(ArticleDocument.name)
    private readonly articleModel: Model<HydratedArticleDocument>,
  ) {}

  async listCategories(): Promise<ArticleCategoryEntity[]> {
    const docs = await this.categoryModel.find().sort({ sort_order: 1, name: 1 }).lean().exec();
    return docs.map((doc) => toCategoryEntity(doc));
  }

  async findCategoryById(id: string): Promise<ArticleCategoryEntity | null> {
    if (!Types.ObjectId.isValid(id)) return null;
    const doc = await this.categoryModel.findById(id).lean().exec();
    return doc ? toCategoryEntity(doc) : null;
  }

  async findCategoryBySlug(slug: string): Promise<ArticleCategoryEntity | null> {
    const doc = await this.categoryModel.findOne({ slug: slug.trim().toLowerCase() }).lean().exec();
    return doc ? toCategoryEntity(doc) : null;
  }

  async createCategory(input: CreateCategoryRecord): Promise<ArticleCategoryEntity> {
    const created = await this.categoryModel.create({
      name: input.name,
      slug: input.slug,
      description: input.description,
      sort_order: input.sortOrder,
    });
    return toCategoryEntity(created.toObject());
  }

  async updateCategory(
    id: string,
    patch: UpdateCategoryRecord,
  ): Promise<ArticleCategoryEntity | null> {
    if (!Types.ObjectId.isValid(id)) return null;
    const update: Record<string, unknown> = {};
    if (patch.name !== undefined) update.name = patch.name;
    if (patch.slug !== undefined) update.slug = patch.slug;
    if (patch.description !== undefined) update.description = patch.description;
    if (patch.sortOrder !== undefined) update.sort_order = patch.sortOrder;

    const updated = await this.categoryModel
      .findByIdAndUpdate(id, { $set: update }, { returnDocument: 'after' })
      .lean()
      .exec();
    return updated ? toCategoryEntity(updated) : null;
  }

  async deleteCategory(id: string): Promise<boolean> {
    if (!Types.ObjectId.isValid(id)) return false;
    const res = await this.categoryModel.deleteOne({ _id: new Types.ObjectId(id) }).exec();
    if (res.deletedCount > 0) {
      await this.articleModel
        .updateMany({ category_id: new Types.ObjectId(id) }, { $set: { category_id: null } })
        .exec();
      return true;
    }
    return false;
  }

  async listArticles(filter: ListArticlesFilter): Promise<ArticleEntity[]> {
    const query: Record<string, unknown> = {};
    if (filter.status) query.status = filter.status;
    if (filter.categoryId && Types.ObjectId.isValid(filter.categoryId)) {
      query.category_id = new Types.ObjectId(filter.categoryId);
    }
    if (filter.locale) query.locale = filter.locale;

    if (filter.q && filter.q.trim().length > 0) {
      const rx = new RegExp(escapeRegexLiteral(filter.q.trim()), 'i');
      query.$or = trusted([{ title: rx }, { excerpt: rx }, { body_markdown: rx }, { tags: rx }]);
    }

    const docs = await this.articleModel
      .find(query)
      .sort({ updated_at: -1 })
      .limit(filter.limit)
      .lean()
      .exec();
    return docs.map((doc) => toArticleEntity(doc));
  }

  async findArticleById(id: string): Promise<ArticleEntity | null> {
    if (!Types.ObjectId.isValid(id)) return null;
    const doc = await this.articleModel.findById(id).lean().exec();
    return doc ? toArticleEntity(doc) : null;
  }

  async findArticleBySlug(
    slug: string,
    statusOnly?: KbArticleStatus,
  ): Promise<ArticleEntity | null> {
    const query: Record<string, unknown> = { slug: slug.trim().toLowerCase() };
    if (statusOnly) query.status = statusOnly;
    const doc = await this.articleModel.findOne(query).lean().exec();
    return doc ? toArticleEntity(doc) : null;
  }

  async createArticle(input: CreateArticleRecord): Promise<ArticleEntity> {
    const created = await this.articleModel.create({
      title: input.title,
      slug: input.slug,
      excerpt: input.excerpt,
      body_markdown: input.bodyMarkdown,
      category_id: input.categoryId ? new Types.ObjectId(input.categoryId) : null,
      status: input.status,
      locale: input.locale,
      tags: input.tags,
      author_id: input.authorId ? new Types.ObjectId(input.authorId) : null,
      published_at: input.publishedAt,
    });
    return toArticleEntity(created.toObject());
  }

  async updateArticle(id: string, patch: UpdateArticleRecord): Promise<ArticleEntity | null> {
    if (!Types.ObjectId.isValid(id)) return null;
    const update: Record<string, unknown> = {};
    if (patch.title !== undefined) update.title = patch.title;
    if (patch.slug !== undefined) update.slug = patch.slug;
    if (patch.excerpt !== undefined) update.excerpt = patch.excerpt;
    if (patch.bodyMarkdown !== undefined) update.body_markdown = patch.bodyMarkdown;
    if (patch.categoryId !== undefined) {
      update.category_id = patch.categoryId ? new Types.ObjectId(patch.categoryId) : null;
    }
    if (patch.status !== undefined) update.status = patch.status;
    if (patch.locale !== undefined) update.locale = patch.locale;
    if (patch.tags !== undefined) update.tags = patch.tags;
    if (patch.publishedAt !== undefined) update.published_at = patch.publishedAt;

    const updated = await this.articleModel
      .findByIdAndUpdate(id, { $set: update }, { returnDocument: 'after' })
      .lean()
      .exec();
    return updated ? toArticleEntity(updated) : null;
  }

  async deleteArticle(id: string): Promise<boolean> {
    if (!Types.ObjectId.isValid(id)) return false;
    const res = await this.articleModel.deleteOne({ _id: new Types.ObjectId(id) }).exec();
    return res.deletedCount > 0;
  }

  async incrementViewCount(id: string): Promise<void> {
    if (!Types.ObjectId.isValid(id)) return;
    await this.articleModel
      .updateOne({ _id: new Types.ObjectId(id) }, { $inc: { view_count: 1 } })
      .exec();
  }

  async recordHelpfulVote(id: string, helpful: boolean): Promise<ArticleEntity | null> {
    if (!Types.ObjectId.isValid(id)) return null;
    const incField = helpful ? { helpful_yes: 1 } : { helpful_no: 1 };
    const updated = await this.articleModel
      .findByIdAndUpdate(id, { $inc: incField }, { returnDocument: 'after' })
      .lean()
      .exec();
    return updated ? toArticleEntity(updated) : null;
  }
}
