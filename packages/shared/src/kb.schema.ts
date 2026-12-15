import { z } from 'zod';
import { objectIdSchema } from './common.schema';
import { SUPPORTED_LOCALES } from './enums.constants';

export const KB_ARTICLE_STATUSES = ['draft', 'published'] as const;
export type KbArticleStatus = (typeof KB_ARTICLE_STATUSES)[number];

export const kbSlugSchema = z
  .string()
  .trim()
  .min(1)
  .max(120)
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'Slug must be lowercase kebab-case');

export const kbCategoryCreateSchema = z
  .object({
    name: z.string().trim().min(1).max(120),
    slug: kbSlugSchema.optional(),
    description: z.string().trim().max(500).optional(),
    sort_order: z.number().int().min(0).max(10000).optional(),
  })
  .strict();

export const kbCategoryUpdateSchema = kbCategoryCreateSchema.partial().strict();

export const kbCategoryDtoSchema = z
  .object({
    id: objectIdSchema,
    name: z.string(),
    slug: z.string(),
    description: z.string().nullable(),
    sort_order: z.number().int(),
    created_at: z.string(),
    updated_at: z.string(),
  })
  .strict();

export const kbArticleCreateSchema = z
  .object({
    title: z.string().trim().min(1).max(200),
    slug: kbSlugSchema.optional(),
    body_markdown: z.string().trim().min(1).max(100_000),
    excerpt: z.string().trim().max(400).optional(),
    category_id: objectIdSchema.nullable().optional(),
    status: z.enum(KB_ARTICLE_STATUSES).optional(),
    locale: z.enum(SUPPORTED_LOCALES).optional(),
    tags: z.array(z.string().trim().min(1).max(40)).max(15).optional(),
  })
  .strict();

export const kbArticleUpdateSchema = kbArticleCreateSchema.partial().strict();

export const kbArticleQuerySchema = z
  .object({
    q: z.string().trim().max(200).optional(),
    status: z.enum(KB_ARTICLE_STATUSES).optional(),
    category_id: objectIdSchema.optional(),
    category_slug: kbSlugSchema.optional(),
    locale: z.enum(SUPPORTED_LOCALES).optional(),
    limit: z.coerce.number().int().min(1).max(100).optional(),
  })
  .strict();

export const kbArticleDtoSchema = z
  .object({
    id: objectIdSchema,
    title: z.string(),
    slug: z.string(),
    excerpt: z.string(),
    body_markdown: z.string(),
    category_id: objectIdSchema.nullable(),
    category_slug: z.string().nullable(),
    category_name: z.string().nullable(),
    status: z.enum(KB_ARTICLE_STATUSES),
    locale: z.enum(SUPPORTED_LOCALES),
    tags: z.array(z.string()),
    author_id: objectIdSchema.nullable(),
    view_count: z.number().int().min(0),
    helpful_yes: z.number().int().min(0),
    helpful_no: z.number().int().min(0),
    public_url: z.string(),
    published_at: z.string().nullable(),
    created_at: z.string(),
    updated_at: z.string(),
  })
  .strict();

export const kbPublicSuggestQuerySchema = z
  .object({
    q: z.string().trim().min(2).max(200),
    locale: z.enum(SUPPORTED_LOCALES).optional(),
    limit: z.coerce.number().int().min(1).max(10).optional(),
  })
  .strict();

export const kbPublicSuggestItemSchema = z
  .object({
    id: objectIdSchema,
    slug: z.string(),
    title: z.string(),
    excerpt: z.string(),
    url: z.string(),
  })
  .strict();

export const kbHelpfulVoteRequestSchema = z
  .object({
    helpful: z.boolean(),
  })
  .strict();

export type KbCategoryCreateInput = z.infer<typeof kbCategoryCreateSchema>;
export type KbCategoryUpdateInput = z.infer<typeof kbCategoryUpdateSchema>;
export type KbCategoryDto = z.infer<typeof kbCategoryDtoSchema>;
export type KbArticleCreateInput = z.infer<typeof kbArticleCreateSchema>;
export type KbArticleUpdateInput = z.infer<typeof kbArticleUpdateSchema>;
export type KbArticleQuery = z.infer<typeof kbArticleQuerySchema>;
export type KbArticleDto = z.infer<typeof kbArticleDtoSchema>;
export type KbPublicSuggestQuery = z.infer<typeof kbPublicSuggestQuerySchema>;
export type KbPublicSuggestItem = z.infer<typeof kbPublicSuggestItemSchema>;
export type KbHelpfulVoteRequest = z.infer<typeof kbHelpfulVoteRequestSchema>;
