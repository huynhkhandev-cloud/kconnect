import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Put,
  Query,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import {
  KNOWLEDGE_DOCUMENT_SOURCES,
  connectHubRequestSchema,
  createKnowledgeDocumentRequestSchema,
  listAiAnswersQuerySchema,
  listKnowledgeDocumentsQuerySchema,
  objectIdSchema,
  testQueryRequestSchema,
  updateAiSettingsRequestSchema,
  updateKnowledgeDocumentRequestSchema,
  type AiAnswerLogDto,
  type AiSettingsResponse,
  type ConnectHubRequest,
  type CreateKnowledgeDocumentRequest,
  type KnowledgeDocumentDto,
  type KnowledgeDocumentSource,
  type ListAiAnswersQuery,
  type ListKnowledgeDocumentsQuery,
  type SuggestTicketReplyResponse,
  type TestQueryRequest,
  type TestQueryResponse,
  type UpdateAiSettingsRequest,
  type UpdateKnowledgeDocumentRequest,
} from '@kconnect/shared';
import multer from 'multer';
import { CurrentUser, Roles } from '../../../common/auth/auth.decorator';
import type { AuthenticatedUser } from '../../../common/auth/auth-user.types';
import { EnforceLimit, RequiresFeature } from '../../../common/billing/billing.decorator';
import { AppError } from '../../../common/errors/app-error.util';
import { ZodValidationPipe } from '../../../common/http/zod-validation.pipe';
import { AiHubConnectionService } from '../application/ai-hub-connection.service';
import { AutoReplyService } from '../application/auto-reply.service';
import { KnowledgeDocumentsService } from '../application/knowledge-documents.service';

interface MulterMemoryFile {
  originalname: string;
  mimetype: string;
  size: number;
  buffer: Buffer;
}

const MULTER_HARD_CAP_BYTES = 15 * 1024 * 1024;

@Controller()
export class AiKnowledgeController {
  constructor(
    private readonly hubConnection: AiHubConnectionService,
    private readonly knowledgeDocs: KnowledgeDocumentsService,
    private readonly autoReply: AutoReplyService,
  ) {}

  // ---- AI Settings & Context Hub Connection (S7.1) ----

  @Roles('admin', 'manager')
  @RequiresFeature('ai_knowledge')
  @Get('ai/settings')
  async getSettings(@CurrentUser() actor: AuthenticatedUser): Promise<AiSettingsResponse> {
    return this.hubConnection.getPublicSettings(actor);
  }

  @Roles('admin')
  @RequiresFeature('ai_knowledge')
  @Put('ai/settings')
  async updateSettings(
    @CurrentUser() actor: AuthenticatedUser,
    @Body(new ZodValidationPipe(updateAiSettingsRequestSchema)) body: UpdateAiSettingsRequest,
  ): Promise<AiSettingsResponse> {
    return this.hubConnection.updateSettings(actor, body);
  }

  @Roles('admin')
  @RequiresFeature('ai_knowledge')
  @Post('ai/hub/connect')
  @HttpCode(HttpStatus.OK)
  async connectHub(
    @CurrentUser() actor: AuthenticatedUser,
    @Body(new ZodValidationPipe(connectHubRequestSchema)) body: ConnectHubRequest,
  ): Promise<AiSettingsResponse> {
    return this.hubConnection.connectHub(actor, body);
  }

  @Roles('admin')
  @RequiresFeature('ai_knowledge')
  @Post('ai/hub/provision-managed')
  @HttpCode(HttpStatus.OK)
  async provisionManagedHub(@CurrentUser() actor: AuthenticatedUser): Promise<AiSettingsResponse> {
    return this.hubConnection.provisionManagedHub(actor);
  }

  @Roles('admin')
  @RequiresFeature('ai_knowledge')
  @Delete('ai/hub')
  @HttpCode(HttpStatus.OK)
  async disconnectHub(
    @CurrentUser() actor: AuthenticatedUser,
  ): Promise<{ disconnected: true; docs_marked_pending: number }> {
    return this.hubConnection.disconnectHub(actor);
  }

  // ---- Knowledge Documents & Sync (S7.2) ----

  @Roles('admin', 'manager')
  @RequiresFeature('ai_knowledge')
  @Get('ai/knowledge')
  async listDocuments(
    @Query(new ZodValidationPipe(listKnowledgeDocumentsQuerySchema))
    query: ListKnowledgeDocumentsQuery,
  ): Promise<{ items: KnowledgeDocumentDto[] }> {
    const items = await this.knowledgeDocs.listDocuments({
      status: query.status,
      source: query.source,
    });
    return { items };
  }

  @Roles('admin', 'manager')
  @RequiresFeature('ai_knowledge')
  @EnforceLimit('ai_knowledge_docs')
  @Post('ai/knowledge')
  @HttpCode(HttpStatus.CREATED)
  async createDocument(
    @CurrentUser() actor: AuthenticatedUser,
    @Body(new ZodValidationPipe(createKnowledgeDocumentRequestSchema))
    body: CreateKnowledgeDocumentRequest,
  ): Promise<KnowledgeDocumentDto> {
    return this.knowledgeDocs.createDocument(actor, body);
  }

  @Roles('admin', 'manager')
  @RequiresFeature('ai_knowledge')
  @EnforceLimit('ai_knowledge_docs')
  @Post('ai/knowledge/upload')
  @HttpCode(HttpStatus.CREATED)
  @UseInterceptors(
    FileInterceptor('file', {
      storage: multer.memoryStorage(),
      limits: {
        fileSize: MULTER_HARD_CAP_BYTES,
        files: 1,
      },
    }),
  )
  async uploadDocument(
    @CurrentUser() actor: AuthenticatedUser,
    @UploadedFile() file: MulterMemoryFile | undefined,
    @Body()
    body?: {
      title?: string;
      source?: string;
      language?: string;
      tags?: string;
    },
  ): Promise<KnowledgeDocumentDto> {
    if (!file) {
      throw new AppError('validation_failed', 'Multipart field "file" is required');
    }

    const parsedTags = body?.tags
      ? body.tags
          .split(',')
          .map((t) => t.trim())
          .filter(Boolean)
      : [];

    const source: KnowledgeDocumentSource = KNOWLEDGE_DOCUMENT_SOURCES.includes(
      body?.source as KnowledgeDocumentSource,
    )
      ? (body?.source as KnowledgeDocumentSource)
      : 'docs';

    const language: 'vi' | 'en' = body?.language === 'en' ? 'en' : 'vi';

    return this.knowledgeDocs.uploadFileDocument(actor, file, {
      title: body?.title,
      source,
      language,
      tags: parsedTags,
    });
  }

  @Roles('admin', 'manager')
  @RequiresFeature('ai_knowledge')
  @Post('ai/knowledge/sync-all')
  @HttpCode(HttpStatus.OK)
  async syncAll(
    @CurrentUser() actor: AuthenticatedUser,
  ): Promise<{ synced: number; failed: number }> {
    return this.knowledgeDocs.syncAllDocuments(actor);
  }

  @Roles('admin', 'manager')
  @RequiresFeature('ai_knowledge')
  @Post('ai/knowledge/test-query')
  @HttpCode(HttpStatus.OK)
  async testQuery(
    @CurrentUser() actor: AuthenticatedUser,
    @Body(new ZodValidationPipe(testQueryRequestSchema)) body: TestQueryRequest,
  ): Promise<TestQueryResponse> {
    return this.knowledgeDocs.runTestQuery(actor, body);
  }

  @Roles('admin', 'manager')
  @RequiresFeature('ai_knowledge')
  @Get('ai/knowledge/:id')
  async getDocument(
    @Param('id', new ZodValidationPipe(objectIdSchema)) id: string,
  ): Promise<KnowledgeDocumentDto> {
    return this.knowledgeDocs.getDocument(id);
  }

  @Roles('admin', 'manager')
  @RequiresFeature('ai_knowledge')
  @Patch('ai/knowledge/:id')
  async updateDocument(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id', new ZodValidationPipe(objectIdSchema)) id: string,
    @Body(new ZodValidationPipe(updateKnowledgeDocumentRequestSchema))
    body: UpdateKnowledgeDocumentRequest,
  ): Promise<KnowledgeDocumentDto> {
    return this.knowledgeDocs.updateDocument(actor, id, body);
  }

  @Roles('admin', 'manager')
  @RequiresFeature('ai_knowledge')
  @Delete('ai/knowledge/:id')
  @HttpCode(HttpStatus.OK)
  async deleteDocument(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id', new ZodValidationPipe(objectIdSchema)) id: string,
  ): Promise<{ deleted: true; hub_deleted: boolean }> {
    return this.knowledgeDocs.deleteDocument(actor, id);
  }

  @Roles('admin', 'manager')
  @RequiresFeature('ai_knowledge')
  @Post('ai/knowledge/:id/sync')
  @HttpCode(HttpStatus.OK)
  async syncDocument(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id', new ZodValidationPipe(objectIdSchema)) id: string,
  ): Promise<KnowledgeDocumentDto> {
    return this.knowledgeDocs.syncDocument(actor, id);
  }

  @Roles('admin', 'manager')
  @RequiresFeature('ai_knowledge')
  @Get('ai/knowledge/:id/job')
  async pollDocumentJob(
    @Param('id', new ZodValidationPipe(objectIdSchema)) id: string,
  ): Promise<KnowledgeDocumentDto> {
    return this.knowledgeDocs.pollDocumentJobStatus(id);
  }

  // ---- AI Answer Log & Analytics (S7.3 / S7.5) ----

  @Roles('admin', 'manager')
  @RequiresFeature('ai_knowledge')
  @Get('ai/answers')
  async listAnswers(
    @Query(new ZodValidationPipe(listAiAnswersQuerySchema)) query: ListAiAnswersQuery,
  ): Promise<{
    items: AiAnswerLogDto[];
    analytics: {
      total: number;
      sent: number;
      suggested: number;
      handoff: number;
      blocked: number;
      total_credits: number;
      avg_latency_ms: number;
    };
  }> {
    return this.autoReply.listAnswerLogs(query);
  }

  // ---- Agent On-Demand Reply Suggestion (S7.5 / T7.5.2) ----

  @Roles('admin', 'manager', 'agent')
  @RequiresFeature('ai_suggest_replies')
  @Post('tickets/:id/ai/suggest')
  @HttpCode(HttpStatus.OK)
  async suggestTicketReply(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id', new ZodValidationPipe(objectIdSchema)) ticketId: string,
  ): Promise<SuggestTicketReplyResponse> {
    return this.autoReply.suggestReplyForTicket(actor, ticketId);
  }
}
