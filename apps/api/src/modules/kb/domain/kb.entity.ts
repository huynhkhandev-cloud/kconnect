import type { KbArticleStatus, SupportedLocale } from '@kconnect/shared';

export interface ArticleCategoryEntity {
  id: string;
  name: string;
  slug: string;
  description: string | null;
  sortOrder: number;
  createdAt: Date;
  updatedAt: Date;
}

export interface ArticleEntity {
  id: string;
  title: string;
  slug: string;
  excerpt: string;
  bodyMarkdown: string;
  categoryId: string | null;
  status: KbArticleStatus;
  locale: SupportedLocale;
  tags: string[];
  authorId: string | null;
  viewCount: number;
  helpfulYes: number;
  helpfulNo: number;
  publishedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}
