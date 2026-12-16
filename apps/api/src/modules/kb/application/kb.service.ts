import { Inject, Injectable } from '@nestjs/common';
import type {
  KbArticleCreateInput,
  KbArticleDto,
  KbArticleQuery,
  KbArticleUpdateInput,
  KbCategoryCreateInput,
  KbCategoryDto,
  KbCategoryUpdateInput,
  KbPublicSuggestItem,
  SupportedLocale,
} from '@kconnect/shared';
import type { AuthenticatedUser } from '../../../common/auth/auth-user.types';
import { AppConfigService } from '../../../common/config/app-config.service';
import { AppError } from '../../../common/errors/app-error.util';
import { TenantContext } from '../../../common/tenancy/tenant-context.util';
import { ChannelsService } from '../../channels';
import { AUDIT_LOG_REPOSITORY, type AuditLogRepository } from '../../audit';
import type { ArticleCategoryEntity, ArticleEntity } from '../domain/kb.entity';
import { KB_REPOSITORY, type KbRepository } from '../domain/kb.repository';
import {
  buildKbExcerpt,
  sanitizeKbMarkdown,
  scoreKbRelevance,
  slugifyKbText,
} from '../domain/kb-sanitizer.util';

@Injectable()
export class KbService {
  constructor(
    @Inject(KB_REPOSITORY)
    private readonly repo: KbRepository,
    private readonly config: AppConfigService,
    private readonly channels: ChannelsService,
    @Inject(AUDIT_LOG_REPOSITORY)
    private readonly auditRepo: AuditLogRepository,
  ) {}

  async listCategories(): Promise<KbCategoryDto[]> {
    const list = await this.repo.listCategories();
    return list.map((c) => this.toCategoryDto(c));
  }

  async createCategory(
    actor: AuthenticatedUser,
    input: KbCategoryCreateInput,
  ): Promise<KbCategoryDto> {
    const slug = input.slug ? input.slug.toLowerCase() : slugifyKbText(input.name);
    const existing = await this.repo.findCategoryBySlug(slug);
    if (existing) {
      throw new AppError(
        'duplicate_resource',
        'A knowledge base category with this slug already exists',
      );
    }

    const created = await this.repo.createCategory({
      name: input.name.trim(),
      slug,
      description: input.description?.trim() ?? null,
      sortOrder: input.sort_order ?? 0,
    });

    await this.auditRepo.create({
      actorType: 'user',
      actorId: actor.id,
      action: 'kb.category_created',
      entityType: 'article_category',
      entityId: created.id,
      changes: { after: { slug: created.slug, name: created.name } },
    });

    return this.toCategoryDto(created);
  }

  async updateCategory(
    actor: AuthenticatedUser,
    id: string,
    input: KbCategoryUpdateInput,
  ): Promise<KbCategoryDto> {
    const existing = await this.repo.findCategoryById(id);
    if (!existing) {
      throw new AppError('not_found', 'Category not found');
    }

    if (input.slug && input.slug.toLowerCase() !== existing.slug) {
      const clash = await this.repo.findCategoryBySlug(input.slug);
      if (clash && clash.id !== id) {
        throw new AppError(
          'duplicate_resource',
          'A knowledge base category with this slug already exists',
        );
      }
    }

    const updated = await this.repo.updateCategory(id, {
      ...(input.name !== undefined ? { name: input.name.trim() } : {}),
      ...(input.slug !== undefined ? { slug: input.slug.toLowerCase() } : {}),
      ...(input.description !== undefined ? { description: input.description.trim() || null } : {}),
      ...(input.sort_order !== undefined ? { sortOrder: input.sort_order } : {}),
    });

    if (!updated) {
      throw new AppError('not_found', 'Category not found');
    }

    await this.auditRepo.create({
      actorType: 'user',
      actorId: actor.id,
      action: 'kb.category_updated',
      entityType: 'article_category',
      entityId: updated.id,
      changes: { after: { slug: updated.slug } },
    });

    return this.toCategoryDto(updated);
  }

  async deleteCategory(actor: AuthenticatedUser, id: string): Promise<{ deleted: true }> {
    const deleted = await this.repo.deleteCategory(id);
    if (!deleted) {
      throw new AppError('not_found', 'Category not found');
    }
    await this.auditRepo.create({
      actorType: 'user',
      actorId: actor.id,
      action: 'kb.category_deleted',
      entityType: 'article_category',
      entityId: id,
    });
    return { deleted: true };
  }

  async listArticles(query: KbArticleQuery): Promise<KbArticleDto[]> {
    const categories = await this.repo.listCategories();
    const catById = new Map(categories.map((c) => [c.id, c]));

    let resolvedCategoryId = query.category_id;
    if (!resolvedCategoryId && query.category_slug) {
      const cat = categories.find((c) => c.slug === query.category_slug);
      if (!cat) return [];
      resolvedCategoryId = cat.id;
    }

    const articles = await this.repo.listArticles({
      q: query.q,
      status: query.status,
      categoryId: resolvedCategoryId,
      locale: query.locale,
      limit: query.limit ?? 30,
    });

    const channel = await this.publicChannelToken();
    return articles.map((article) => this.toArticleDto(article, catById, channel));
  }

  async getArticleById(id: string): Promise<KbArticleDto> {
    const article = await this.repo.findArticleById(id);
    if (!article) {
      throw new AppError('not_found', 'Article not found');
    }
    const categories = await this.repo.listCategories();
    const catById = new Map(categories.map((c) => [c.id, c]));
    return this.toArticleDto(article, catById, await this.publicChannelToken());
  }

  async createArticle(
    actor: AuthenticatedUser,
    input: KbArticleCreateInput,
  ): Promise<KbArticleDto> {
    if (input.category_id) {
      const cat = await this.repo.findCategoryById(input.category_id);
      if (!cat) {
        throw new AppError('not_found', 'Referenced category not found');
      }
    }

    const sanitizedBody = sanitizeKbMarkdown(input.body_markdown);
    if (!sanitizedBody) {
      throw new AppError(
        'business_rule_violated',
        'Article body cannot be empty after sanitization',
      );
    }

    const slug = await this.ensureUniqueArticleSlug(input.slug ?? slugifyKbText(input.title));
    const status = input.status ?? 'draft';
    const created = await this.repo.createArticle({
      title: input.title.trim(),
      slug,
      excerpt: buildKbExcerpt(sanitizedBody, input.excerpt),
      bodyMarkdown: sanitizedBody,
      categoryId: input.category_id ?? null,
      status,
      locale: input.locale ?? 'vi',
      tags: Array.from(new Set((input.tags ?? []).map((t) => t.trim().toLowerCase()))),
      authorId: actor.id,
      publishedAt: status === 'published' ? new Date() : null,
    });

    await this.auditRepo.create({
      actorType: 'user',
      actorId: actor.id,
      action: 'kb.article_created',
      entityType: 'article',
      entityId: created.id,
      changes: { after: { slug: created.slug, status: created.status } },
    });

    const categories = await this.repo.listCategories();
    return this.toArticleDto(
      created,
      new Map(categories.map((c) => [c.id, c])),
      await this.publicChannelToken(),
    );
  }

  async updateArticle(
    actor: AuthenticatedUser,
    id: string,
    input: KbArticleUpdateInput,
  ): Promise<KbArticleDto> {
    const existing = await this.repo.findArticleById(id);
    if (!existing) {
      throw new AppError('not_found', 'Article not found');
    }

    if (input.category_id) {
      const cat = await this.repo.findCategoryById(input.category_id);
      if (!cat) {
        throw new AppError('not_found', 'Referenced category not found');
      }
    }

    let nextSlug = existing.slug;
    if (input.slug && input.slug.toLowerCase() !== existing.slug) {
      const clash = await this.repo.findArticleBySlug(input.slug);
      if (clash && clash.id !== id) {
        throw new AppError('duplicate_resource', 'An article with this slug already exists');
      }
      nextSlug = input.slug.toLowerCase();
    }

    const nextBody =
      input.body_markdown !== undefined
        ? sanitizeKbMarkdown(input.body_markdown)
        : existing.bodyMarkdown;
    if (!nextBody) {
      throw new AppError(
        'business_rule_violated',
        'Article body cannot be empty after sanitization',
      );
    }

    const nextStatus = input.status ?? existing.status;
    let nextPublishedAt = existing.publishedAt;
    if (nextStatus === 'published' && !existing.publishedAt) {
      nextPublishedAt = new Date();
    } else if (nextStatus === 'draft') {
      nextPublishedAt = null;
    }

    const updated = await this.repo.updateArticle(id, {
      ...(input.title !== undefined ? { title: input.title.trim() } : {}),
      slug: nextSlug,
      bodyMarkdown: nextBody,
      excerpt:
        input.excerpt !== undefined || input.body_markdown !== undefined
          ? buildKbExcerpt(nextBody, input.excerpt)
          : existing.excerpt,
      ...(input.category_id !== undefined ? { categoryId: input.category_id } : {}),
      status: nextStatus,
      ...(input.locale !== undefined ? { locale: input.locale } : {}),
      ...(input.tags !== undefined
        ? { tags: Array.from(new Set(input.tags.map((t) => t.trim().toLowerCase()))) }
        : {}),
      publishedAt: nextPublishedAt,
    });

    if (!updated) {
      throw new AppError('not_found', 'Article not found');
    }

    await this.auditRepo.create({
      actorType: 'user',
      actorId: actor.id,
      action: 'kb.article_updated',
      entityType: 'article',
      entityId: updated.id,
      changes: { after: { slug: updated.slug, status: updated.status } },
    });

    const categories = await this.repo.listCategories();
    return this.toArticleDto(
      updated,
      new Map(categories.map((c) => [c.id, c])),
      await this.publicChannelToken(),
    );
  }

  async deleteArticle(actor: AuthenticatedUser, id: string): Promise<{ deleted: true }> {
    const deleted = await this.repo.deleteArticle(id);
    if (!deleted) {
      throw new AppError('not_found', 'Article not found');
    }
    await this.auditRepo.create({
      actorType: 'user',
      actorId: actor.id,
      action: 'kb.article_deleted',
      entityType: 'article',
      entityId: id,
    });
    return { deleted: true };
  }

  // ---- Public Help Center & Widget Suggestions ----

  async listPublicArticles(query: Omit<KbArticleQuery, 'status'>): Promise<KbArticleDto[]> {
    return this.listArticles({
      ...query,
      status: 'published',
    });
  }

  async getPublicArticleBySlug(slug: string): Promise<KbArticleDto> {
    const article = await this.repo.findArticleBySlug(slug, 'published');
    if (!article) {
      throw new AppError('not_found', 'Article not found');
    }
    await this.repo.incrementViewCount(article.id);
    const categories = await this.repo.listCategories();
    return this.toArticleDto(
      { ...article, viewCount: article.viewCount + 1 },
      new Map(categories.map((c) => [c.id, c])),
      await this.publicChannelToken(),
    );
  }

  async votePublicHelpful(
    slug: string,
    helpful: boolean,
  ): Promise<{ slug: string; helpful_yes: number; helpful_no: number }> {
    const article = await this.repo.findArticleBySlug(slug, 'published');
    if (!article) {
      throw new AppError('not_found', 'Article not found');
    }
    const updated = await this.repo.recordHelpfulVote(article.id, helpful);
    return {
      slug: article.slug,
      helpful_yes: updated?.helpfulYes ?? article.helpfulYes,
      helpful_no: updated?.helpfulNo ?? article.helpfulNo,
    };
  }

  async suggestPublicArticles(
    q: string,
    locale?: SupportedLocale,
    limit = 3,
  ): Promise<KbPublicSuggestItem[]> {
    const candidates = await this.repo.listArticles({
      status: 'published',
      ...(locale ? { locale } : {}),
      limit: 100,
    });

    const scored = candidates
      .map((article) => ({ article, score: scoreKbRelevance(article, q) }))
      .filter((entry) => entry.score > 0)
      .sort((a, b) => b.score - a.score || b.article.viewCount - a.article.viewCount)
      .slice(0, limit);

    const channel = await this.publicChannelToken();
    return scored.map(({ article }) => ({
      id: article.id,
      slug: article.slug,
      title: article.title,
      excerpt: article.excerpt,
      url: this.buildPublicArticleUrl(article.slug, channel),
    }));
  }

  private async ensureUniqueArticleSlug(base: string): Promise<string> {
    const clean = base.toLowerCase();
    const first = await this.repo.findArticleBySlug(clean);
    if (!first) return clean;
    for (let suffix = 2; suffix <= 20; suffix++) {
      const candidate = `${clean}-${suffix}`;
      const exists = await this.repo.findArticleBySlug(candidate);
      if (!exists) return candidate;
    }
    return `${clean}-${Date.now().toString(36)}`;
  }

  private async publicChannelToken() {
    const tenant = TenantContext.get();
    if (!tenant || tenant.publicChannelToken) return tenant?.publicChannelToken;
    const [channel] = await this.channels.listChannels({ type: 'web_chat', is_active: true });
    return channel?.publicToken;
  }

  private buildPublicArticleUrl(slug: string, channel?: string): string {
    const base = this.config.get('DASHBOARD_URL').replace(/\/+$/, '');
    const suffix = channel ? '?channel_token=' + encodeURIComponent(channel) : '';
    return base + '/help/' + encodeURIComponent(slug) + suffix;
  }

  private toCategoryDto(entity: ArticleCategoryEntity): KbCategoryDto {
    return {
      id: entity.id,
      name: entity.name,
      slug: entity.slug,
      description: entity.description,
      sort_order: entity.sortOrder,
      created_at: entity.createdAt.toISOString(),
      updated_at: entity.updatedAt.toISOString(),
    };
  }

  private toArticleDto(
    entity: ArticleEntity,
    catById: Map<string, ArticleCategoryEntity>,
    channel: string | undefined,
  ): KbArticleDto {
    const cat = entity.categoryId ? (catById.get(entity.categoryId) ?? null) : null;
    return {
      id: entity.id,
      title: entity.title,
      slug: entity.slug,
      excerpt: entity.excerpt,
      body_markdown: entity.bodyMarkdown,
      category_id: entity.categoryId,
      category_slug: cat?.slug ?? null,
      category_name: cat?.name ?? null,
      status: entity.status,
      locale: entity.locale,
      tags: entity.tags,
      author_id: entity.authorId,
      view_count: entity.viewCount,
      helpful_yes: entity.helpfulYes,
      helpful_no: entity.helpfulNo,
      public_url: this.buildPublicArticleUrl(entity.slug, channel),
      published_at: entity.publishedAt ? entity.publishedAt.toISOString() : null,
      created_at: entity.createdAt.toISOString(),
      updated_at: entity.updatedAt.toISOString(),
    };
  }
}
