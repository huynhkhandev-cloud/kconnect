import { Body, Controller, Delete, Get, Param, Patch, Post, Query } from '@nestjs/common';
import {
  kbArticleCreateSchema,
  kbArticleQuerySchema,
  kbArticleUpdateSchema,
  kbCategoryCreateSchema,
  kbCategoryUpdateSchema,
  kbHelpfulVoteRequestSchema,
  kbPublicSuggestQuerySchema,
  kbSlugSchema,
  objectIdSchema,
  type KbArticleCreateInput,
  type KbArticleQuery,
  type KbArticleUpdateInput,
  type KbCategoryCreateInput,
  type KbCategoryUpdateInput,
  type KbHelpfulVoteRequest,
  type KbPublicSuggestQuery,
} from '@kconnect/shared';
import type { AuthenticatedUser } from '../../../common/auth/auth-user.types';
import { AllowApiToken, CurrentUser, Public, Roles } from '../../../common/auth/auth.decorator';
import { RequiresFeature } from '../../../common/billing/billing.decorator';
import { ZodValidationPipe } from '../../../common/http/zod-validation.pipe';
import { KbService } from '../application/kb.service';

@Controller('kb')
export class KbController {
  constructor(private readonly kbService: KbService) {}

  // ---- Public Help Center & Widget endpoints ----

  @Public()
  @Get('public/categories')
  listPublicCategories() {
    return this.kbService.listCategories();
  }

  @Public()
  @Get('public/articles')
  listPublicArticles(@Query(new ZodValidationPipe(kbArticleQuerySchema)) query: KbArticleQuery) {
    return this.kbService.listPublicArticles(query);
  }

  @Public()
  @Get('public/articles/:slug')
  getPublicArticle(@Param('slug', new ZodValidationPipe(kbSlugSchema)) slug: string) {
    return this.kbService.getPublicArticleBySlug(slug);
  }

  @Public()
  @Post('public/articles/:slug/helpful')
  voteHelpful(
    @Param('slug', new ZodValidationPipe(kbSlugSchema)) slug: string,
    @Body(new ZodValidationPipe(kbHelpfulVoteRequestSchema)) body: KbHelpfulVoteRequest,
  ) {
    return this.kbService.votePublicHelpful(slug, body.helpful);
  }

  @Public()
  @Get('public/suggest')
  suggestPublicArticles(
    @Query(new ZodValidationPipe(kbPublicSuggestQuerySchema)) query: KbPublicSuggestQuery,
  ) {
    return this.kbService.suggestPublicArticles(query.q, query.locale, query.limit ?? 3);
  }

  // ---- Authenticated Dashboard & Agent endpoints ----

  @Get('categories')
  @AllowApiToken('kb:read')
  listCategories() {
    return this.kbService.listCategories();
  }

  @Roles('admin', 'manager')
  @RequiresFeature('knowledge_base')
  @Post('categories')
  createCategory(
    @CurrentUser() actor: AuthenticatedUser,
    @Body(new ZodValidationPipe(kbCategoryCreateSchema)) body: KbCategoryCreateInput,
  ) {
    return this.kbService.createCategory(actor, body);
  }

  @Roles('admin', 'manager')
  @Patch('categories/:id')
  updateCategory(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id', new ZodValidationPipe(objectIdSchema)) id: string,
    @Body(new ZodValidationPipe(kbCategoryUpdateSchema)) body: KbCategoryUpdateInput,
  ) {
    return this.kbService.updateCategory(actor, id, body);
  }

  @Roles('admin', 'manager')
  @Delete('categories/:id')
  deleteCategory(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id', new ZodValidationPipe(objectIdSchema)) id: string,
  ) {
    return this.kbService.deleteCategory(actor, id);
  }

  @Get('articles')
  @AllowApiToken('kb:read')
  listArticles(@Query(new ZodValidationPipe(kbArticleQuerySchema)) query: KbArticleQuery) {
    return this.kbService.listArticles(query);
  }

  @Get('articles/:id')
  @AllowApiToken('kb:read')
  getArticle(@Param('id', new ZodValidationPipe(objectIdSchema)) id: string) {
    return this.kbService.getArticleById(id);
  }

  @Roles('admin', 'manager')
  @Post('articles')
  createArticle(
    @CurrentUser() actor: AuthenticatedUser,
    @Body(new ZodValidationPipe(kbArticleCreateSchema)) body: KbArticleCreateInput,
  ) {
    return this.kbService.createArticle(actor, body);
  }

  @Roles('admin', 'manager')
  @Patch('articles/:id')
  updateArticle(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id', new ZodValidationPipe(objectIdSchema)) id: string,
    @Body(new ZodValidationPipe(kbArticleUpdateSchema)) body: KbArticleUpdateInput,
  ) {
    return this.kbService.updateArticle(actor, id, body);
  }

  @Roles('admin', 'manager')
  @Delete('articles/:id')
  deleteArticle(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id', new ZodValidationPipe(objectIdSchema)) id: string,
  ) {
    return this.kbService.deleteArticle(actor, id);
  }
}
