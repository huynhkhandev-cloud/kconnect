import type { KbArticleStatus, SupportedLocale } from '@kconnect/shared';
import type { ArticleCategoryEntity, ArticleEntity } from './kb.entity';

export const KB_REPOSITORY = Symbol('KB_REPOSITORY');

export interface CreateCategoryRecord {
  name: string;
  slug: string;
  description: string | null;
  sortOrder: number;
}

export interface UpdateCategoryRecord {
  name?: string;
  slug?: string;
  description?: string | null;
  sortOrder?: number;
}

export interface CreateArticleRecord {
  title: string;
  slug: string;
  excerpt: string;
  bodyMarkdown: string;
  categoryId: string | null;
  status: KbArticleStatus;
  locale: SupportedLocale;
  tags: string[];
  authorId: string | null;
  publishedAt: Date | null;
}

export interface UpdateArticleRecord {
  title?: string;
  slug?: string;
  excerpt?: string;
  bodyMarkdown?: string;
  categoryId?: string | null;
  status?: KbArticleStatus;
  locale?: SupportedLocale;
  tags?: string[];
  publishedAt?: Date | null;
}

export interface ListArticlesFilter {
  q?: string;
  status?: KbArticleStatus;
  categoryId?: string;
  locale?: SupportedLocale;
  limit: number;
}

export interface KbRepository {
  listCategories(): Promise<ArticleCategoryEntity[]>;
  findCategoryById(id: string): Promise<ArticleCategoryEntity | null>;
  findCategoryBySlug(slug: string): Promise<ArticleCategoryEntity | null>;
  createCategory(input: CreateCategoryRecord): Promise<ArticleCategoryEntity>;
  updateCategory(id: string, patch: UpdateCategoryRecord): Promise<ArticleCategoryEntity | null>;
  deleteCategory(id: string): Promise<boolean>;

  listArticles(filter: ListArticlesFilter): Promise<ArticleEntity[]>;
  findArticleById(id: string): Promise<ArticleEntity | null>;
  findArticleBySlug(slug: string, statusOnly?: KbArticleStatus): Promise<ArticleEntity | null>;
  createArticle(input: CreateArticleRecord): Promise<ArticleEntity>;
  updateArticle(id: string, patch: UpdateArticleRecord): Promise<ArticleEntity | null>;
  deleteArticle(id: string): Promise<boolean>;
  incrementViewCount(id: string): Promise<void>;
  recordHelpfulVote(id: string, helpful: boolean): Promise<ArticleEntity | null>;
}
