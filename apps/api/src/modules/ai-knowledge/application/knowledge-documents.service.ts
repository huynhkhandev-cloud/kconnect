import { createHash } from 'node:crypto';
import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import {
  MAX_KNOWLEDGE_DOC_BODY_CHARS,
  MAX_KNOWLEDGE_UPLOAD_BYTES,
  type CreateKnowledgeDocumentRequest,
  type KnowledgeDocumentDto,
  type KnowledgeDocumentSource,
  type KnowledgeDocumentStatus,
  type TestQueryRequest,
  type TestQueryResponse,
  type UpdateKnowledgeDocumentRequest,
} from '@kconnect/shared';
import type { AuthenticatedUser } from '../../../common/auth/auth-user.types';
import {
  ENTITLEMENT_SERVICE,
  type EntitlementServicePort,
} from '../../../common/billing/entitlement.port';
import { AppError } from '../../../common/errors/app-error.util';
import {
  DOMAIN_EVENTS,
  type AiKnowledgeSyncFailedEvent,
  type AuditRecordEvent,
} from '../../../common/events/domain-events.constants';
import { TenantContext } from '../../../common/tenancy/tenant-context.util';
import type { KnowledgeDocumentEntity } from '../domain/ai-knowledge.entity';
import {
  AI_ANSWER_REPOSITORY,
  AI_SETTINGS_REPOSITORY,
  KNOWLEDGE_DOCUMENT_REPOSITORY,
  type AiAnswerRepository,
  type AiSettingsRepository,
  type KnowledgeDocumentRepository,
} from '../domain/ai-knowledge.repository';
import {
  ANSWER_GENERATOR,
  KNOWLEDGE_PROVIDER,
  type AnswerGenerator,
  type KnowledgeProvider,
} from '../domain/knowledge-provider.port';
import { applyOutputGuardrails } from '../domain/output-guardrails.util';
import { redactPiiForHubQuery } from '../domain/pii-redactor.util';
import { scanDocumentForSecrets } from '../domain/secret-guard.util';
import { AiHubConnectionService } from './ai-hub-connection.service';

const ALLOWED_UPLOAD_EXTENSIONS = new Set([
  '.txt',
  '.md',
  '.markdown',
  '.csv',
  '.jsonl',
  '.pdf',
  '.docx',
  '.xlsx',
]);

const TEXT_EXTENSIONS = new Set(['.txt', '.md', '.markdown', '.csv', '.jsonl']);

function sha256(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

function getFileExtension(filename: string): string {
  const idx = filename.lastIndexOf('.');
  return idx >= 0 ? filename.slice(idx).toLowerCase() : '';
}

export function presentKnowledgeDocument(
  entity: KnowledgeDocumentEntity,
  includeBody = false,
): KnowledgeDocumentDto {
  return {
    id: entity.id,
    workspace_id: entity.workspaceId,
    title: entity.title,
    source: entity.source,
    format: entity.format,
    language: entity.language,
    ...(includeBody ? { body: entity.body } : {}),
    body_hash: entity.bodyHash,
    external_id: entity.externalId,
    hub_document_id: entity.hubDocumentId,
    hub_job_id: entity.hubJobId,
    status: entity.status,
    sensitivity: entity.sensitivity,
    tags: entity.tags,
    size_bytes: entity.sizeBytes,
    last_synced_at: entity.lastSyncedAt ? entity.lastSyncedAt.toISOString() : null,
    error: entity.error,
    created_at: entity.createdAt.toISOString(),
    updated_at: entity.updatedAt.toISOString(),
    version: entity.version,
  };
}

@Injectable()
export class KnowledgeDocumentsService {
  private readonly logger = new Logger(KnowledgeDocumentsService.name);

  constructor(
    @Inject(KNOWLEDGE_DOCUMENT_REPOSITORY)
    private readonly docsRepo: KnowledgeDocumentRepository,
    @Inject(AI_SETTINGS_REPOSITORY)
    private readonly settingsRepo: AiSettingsRepository,
    @Inject(AI_ANSWER_REPOSITORY)
    private readonly answerRepo: AiAnswerRepository,
    @Inject(KNOWLEDGE_PROVIDER)
    private readonly knowledgeProvider: KnowledgeProvider,
    @Inject(ANSWER_GENERATOR)
    private readonly answerGenerator: AnswerGenerator,
    private readonly hubConnection: AiHubConnectionService,
    private readonly events: EventEmitter2,
    @Optional()
    @Inject(ENTITLEMENT_SERVICE)
    private readonly entitlements?: EntitlementServicePort,
  ) {}

  private requireWorkspaceId(): string {
    return TenantContext.requireWorkspaceId();
  }

  private assertCleanOfSecrets(title: string, body: string): void {
    const scan = scanDocumentForSecrets(title, body);
    if (!scan.clean) {
      throw new AppError(
        'business_rule_violated',
        `Document rejected by Secret Guard: detected ${scan.findings.map((f) => f.rule).join(', ')}`,
        {
          secret_guard_findings: scan.findings,
        },
      );
    }
  }

  async listDocuments(filter?: {
    status?: KnowledgeDocumentStatus;
    source?: KnowledgeDocumentSource;
  }): Promise<KnowledgeDocumentDto[]> {
    const workspaceId = this.requireWorkspaceId();
    const docs = await this.docsRepo.listByWorkspace(workspaceId, filter);
    return docs.map((d) => presentKnowledgeDocument(d, false));
  }

  async getDocument(id: string): Promise<KnowledgeDocumentDto> {
    const workspaceId = this.requireWorkspaceId();
    const doc = await this.docsRepo.findById(workspaceId, id);
    if (!doc) {
      throw new AppError('not_found', 'Knowledge document not found');
    }
    return presentKnowledgeDocument(doc, true);
  }

  async createDocument(
    actor: AuthenticatedUser,
    input: CreateKnowledgeDocumentRequest,
  ): Promise<KnowledgeDocumentDto> {
    const workspaceId = this.requireWorkspaceId();
    this.assertCleanOfSecrets(input.title, input.body);

    const bodyHash = sha256(input.body);
    const sizeBytes = Buffer.byteLength(input.body, 'utf8');
    const uniqueSuffix = `${Date.now().toString(36)}-${createHash('sha256')
      .update(`${workspaceId}:${input.title}:${bodyHash}:${Math.random()}`)
      .digest('hex')
      .slice(0, 10)}`;
    const externalId = `kc:${workspaceId}:${uniqueSuffix}`;

    let created = await this.docsRepo.create({
      workspaceId,
      title: input.title,
      source: input.source,
      format: input.format,
      language: input.language,
      body: input.body,
      bodyHash,
      externalId,
      sensitivity: input.sensitivity,
      tags: input.tags,
      sizeBytes,
      status: 'pending',
    });

    if (input.auto_sync) {
      created = await this.syncDocumentInternal(workspaceId, created, actor.id);
    }

    return presentKnowledgeDocument(created, true);
  }

  async uploadFileDocument(
    actor: AuthenticatedUser,
    file: { originalname: string; mimetype: string; size: number; buffer: Buffer },
    meta: {
      title?: string;
      source?: KnowledgeDocumentSource;
      language?: 'vi' | 'en';
      tags?: string[];
    } = {},
  ): Promise<KnowledgeDocumentDto> {
    const workspaceId = this.requireWorkspaceId();
    if (
      file.size > MAX_KNOWLEDGE_UPLOAD_BYTES ||
      file.buffer.byteLength > MAX_KNOWLEDGE_UPLOAD_BYTES
    ) {
      throw new AppError('file_too_large', 'Knowledge file exceeds 10 MB limit');
    }

    const ext = getFileExtension(file.originalname);
    if (!ALLOWED_UPLOAD_EXTENSIONS.has(ext)) {
      throw new AppError(
        'invalid_file_type',
        `Unsupported knowledge file extension '${ext}'. Allowed: PDF, DOCX, XLSX, CSV, JSONL, MD, TXT.`,
      );
    }

    const title = meta.title?.trim() || file.originalname.replace(/\.[^.]+$/, '');
    const isPlainText = TEXT_EXTENSIONS.has(ext);
    const extractedBody = isPlainText
      ? file.buffer.toString('utf8').slice(0, MAX_KNOWLEDGE_DOC_BODY_CHARS)
      : `[Uploaded ${ext.slice(1).toUpperCase()} file: ${file.originalname} (${file.buffer.byteLength} bytes)]`;

    this.assertCleanOfSecrets(title, extractedBody);

    const bodyHash = createHash('sha256').update(file.buffer).digest('hex');
    const externalId = `kc:${workspaceId}:file-${bodyHash.slice(0, 16)}`;

    let doc = await this.docsRepo.create({
      workspaceId,
      title,
      source: meta.source ?? 'docs',
      format: ext === '.md' || ext === '.markdown' ? 'markdown' : 'text',
      language: meta.language ?? 'vi',
      body: extractedBody,
      bodyHash,
      externalId,
      sensitivity: 'internal',
      tags: meta.tags ?? [],
      sizeBytes: file.buffer.byteLength,
      status: 'pending',
    });

    const creds = await this.hubConnection.getDecryptedCredentials(workspaceId);
    if (creds) {
      try {
        const uploaded = await this.knowledgeProvider.uploadFile({
          credentials: creds,
          externalId: doc.externalId,
          filename: file.originalname,
          mimeType: file.mimetype || 'application/octet-stream',
          buffer: file.buffer,
          title: doc.title,
          source: doc.source,
          language: doc.language,
          sensitivity: doc.sensitivity,
          tags: doc.tags,
        });
        doc =
          (await this.docsRepo.update(workspaceId, doc.id, {
            hubDocumentId: uploaded.hubDocumentId,
            hubJobId: uploaded.hubJobId,
            status: uploaded.status,
            lastSyncedAt: uploaded.status === 'synced' ? new Date() : null,
            error: null,
          })) ?? doc;
      } catch (err) {
        const message = err instanceof Error ? err.message : 'File upload to Context Hub failed';
        doc =
          (await this.docsRepo.update(workspaceId, doc.id, {
            status: 'error',
            error: message,
          })) ?? doc;
      }
    }

    return presentKnowledgeDocument(doc, true);
  }

  async updateDocument(
    actor: AuthenticatedUser,
    id: string,
    input: UpdateKnowledgeDocumentRequest,
  ): Promise<KnowledgeDocumentDto> {
    const workspaceId = this.requireWorkspaceId();
    const existing = await this.docsRepo.findById(workspaceId, id);
    if (!existing) {
      throw new AppError('not_found', 'Knowledge document not found');
    }
    if (existing.status === 'read_only_plan') {
      throw new AppError(
        'limit_reached',
        'This document is read-only because your workspace exceeds its plan document limit',
        { feature: 'ai_knowledge_docs', upgrade_url: '/settings/billing/plans' },
      );
    }

    const nextTitle = input.title ?? existing.title;
    const nextBody = input.body ?? existing.body;
    this.assertCleanOfSecrets(nextTitle, nextBody);

    let updated = await this.docsRepo.update(workspaceId, id, {
      ...(input.title !== undefined ? { title: input.title } : {}),
      ...(input.source !== undefined ? { source: input.source } : {}),
      ...(input.format !== undefined ? { format: input.format } : {}),
      ...(input.language !== undefined ? { language: input.language } : {}),
      ...(input.body !== undefined
        ? {
            body: input.body,
            bodyHash: sha256(input.body),
            sizeBytes: Buffer.byteLength(input.body, 'utf8'),
            status: 'pending',
          }
        : {}),
      ...(input.sensitivity !== undefined ? { sensitivity: input.sensitivity } : {}),
      ...(input.tags !== undefined ? { tags: input.tags } : {}),
    });

    if (!updated) {
      throw new AppError('not_found', 'Knowledge document not found');
    }

    if (input.auto_sync !== false) {
      updated = await this.syncDocumentInternal(workspaceId, updated, actor.id);
    }

    return presentKnowledgeDocument(updated, true);
  }

  async deleteDocument(
    actor: AuthenticatedUser,
    id: string,
  ): Promise<{ deleted: true; hub_deleted: boolean }> {
    const workspaceId = this.requireWorkspaceId();
    const existing = await this.docsRepo.findById(workspaceId, id);
    if (!existing) {
      throw new AppError('not_found', 'Knowledge document not found');
    }

    let hubDeleted = false;
    if (existing.hubDocumentId) {
      const creds = await this.hubConnection.getDecryptedCredentials(workspaceId);
      if (creds) {
        const res = await this.knowledgeProvider.remove(creds, existing.hubDocumentId);
        hubDeleted = res.deleted;
      }
    }

    await this.docsRepo.delete(workspaceId, id);

    this.events.emit(DOMAIN_EVENTS.AUDIT_RECORD, {
      actorType: 'user',
      actorId: actor.id,
      action: 'ai.document.deleted',
      entityType: 'knowledge_document',
      entityId: id,
      changes: {
        before: { title: existing.title, hub_document_id: existing.hubDocumentId },
        after: null,
      },
    } satisfies AuditRecordEvent);

    return { deleted: true, hub_deleted: hubDeleted };
  }

  async syncDocument(actor: AuthenticatedUser, id: string): Promise<KnowledgeDocumentDto> {
    const workspaceId = this.requireWorkspaceId();
    const doc = await this.docsRepo.findById(workspaceId, id);
    if (!doc) {
      throw new AppError('not_found', 'Knowledge document not found');
    }
    if (doc.status === 'read_only_plan') {
      throw new AppError(
        'limit_reached',
        'Upgrade your plan to sync documents above your ai_knowledge_docs limit',
        { feature: 'ai_knowledge_docs', upgrade_url: '/settings/billing/plans' },
      );
    }
    const synced = await this.syncDocumentInternal(workspaceId, doc, actor.id);
    return presentKnowledgeDocument(synced, false);
  }

  async syncAllDocuments(actor: AuthenticatedUser): Promise<{ synced: number; failed: number }> {
    const workspaceId = this.requireWorkspaceId();
    const docs = await this.docsRepo.listByWorkspace(workspaceId);
    let synced = 0;
    let failed = 0;
    for (const doc of docs) {
      if (doc.status === 'read_only_plan') continue;
      const result = await this.syncDocumentInternal(workspaceId, doc, actor.id);
      if (result.status === 'error') {
        failed += 1;
      } else {
        synced += 1;
      }
    }
    return { synced, failed };
  }

  async pollDocumentJobStatus(id: string): Promise<KnowledgeDocumentDto> {
    const workspaceId = this.requireWorkspaceId();
    const doc = await this.docsRepo.findById(workspaceId, id);
    if (!doc) {
      throw new AppError('not_found', 'Knowledge document not found');
    }
    if (!doc.hubJobId) {
      return presentKnowledgeDocument(doc, false);
    }
    const creds = await this.hubConnection.getDecryptedCredentials(workspaceId);
    if (!creds) {
      return presentKnowledgeDocument(doc, false);
    }
    const job = await this.knowledgeProvider.getJob(creds, doc.hubJobId);
    let updated = doc;
    if (job.status === 'completed') {
      updated =
        (await this.docsRepo.update(workspaceId, doc.id, {
          status: 'synced',
          lastSyncedAt: new Date(),
          error: null,
          ...(job.documentId ? { hubDocumentId: job.documentId } : {}),
        })) ?? doc;
    } else if (job.status === 'failed') {
      updated =
        (await this.docsRepo.update(workspaceId, doc.id, {
          status: 'error',
          error: job.error ?? 'Context Hub indexing job failed',
        })) ?? doc;
    }
    return presentKnowledgeDocument(updated, false);
  }

  /**
   * "Try it" test-query endpoint (T7.2.5, docs/21 §6):
   * Redacts PII, retrieves chunks from Context Hub, consumes 1 `ai_credit`,
   * generates grounded answer with guardrails, and returns full diagnostics.
   */
  async runTestQuery(
    actor: AuthenticatedUser,
    input: TestQueryRequest,
  ): Promise<TestQueryResponse> {
    const workspaceId = this.requireWorkspaceId();
    const startMs = Date.now();
    const settings = await this.hubConnection.getOrCreateSettings(workspaceId);
    const creds = await this.hubConnection.getDecryptedCredentials(workspaceId);
    if (!creds) {
      throw new AppError(
        'business_rule_violated',
        'Connect a Context Hub organization before running test queries',
      );
    }

    const { redacted } = redactPiiForHubQuery(input.query);
    const retrieval = await this.knowledgeProvider.query({
      credentials: creds,
      task: redacted,
      limit: input.limit,
      tokenBudget: input.token_budget,
    });

    let creditsConsumed = 0;
    const messageKey = `test-query:${actor.id}:${Date.now()}`;

    if (retrieval.hits.length < settings.guardrails.min_hits) {
      const latencyMs = Date.now() - startMs;
      await this.answerRepo.createIdempotent({
        workspaceId,
        ticketId: null,
        messageId: messageKey,
        mode: settings.mode,
        outcome: 'handoff',
        handoffReason: 'insufficient_knowledge_hits',
        hubAuditId: retrieval.auditId,
        answerPreview: null,
        citations: [],
        credits: 0,
        tokensIn: 0,
        tokensOut: 0,
        latencyMs,
      });

      return {
        redacted_query: redacted,
        answer: null,
        outcome: 'handoff',
        handoff_reason: 'insufficient_knowledge_hits',
        citations: [],
        hits: retrieval.hits.map((h) => ({
          document_id: h.documentId,
          title: h.title,
          snippet: h.snippet,
          score: h.score,
          source: h.source,
        })),
        missing: retrieval.missing,
        hub_audit_id: retrieval.auditId,
        credits_consumed: 0,
        latency_ms: latencyMs,
      };
    }

    if (this.entitlements) {
      await this.entitlements.consume('ai_credits', 1, {
        workspaceId,
        idempotencyKey: messageKey,
        refType: 'ai_test_query',
        refId: actor.id,
      });
      creditsConsumed = 1;
    }

    const generated = await this.answerGenerator.generate({
      question: redacted,
      history: [],
      hits: retrieval.hits,
      instructions: retrieval.instructions,
      language: input.language,
      guardrails: settings.guardrails,
      mode: 'test',
    });

    const guard = applyOutputGuardrails({
      answer: generated.answer,
      citations: generated.citations,
      guardrails: settings.guardrails,
      requireCitations: true,
    });

    const latencyMs = Date.now() - startMs;
    const outcome = guard.ok ? 'suggested' : 'blocked';

    await this.answerRepo.createIdempotent({
      workspaceId,
      ticketId: null,
      messageId: messageKey,
      mode: settings.mode,
      outcome,
      handoffReason: guard.blockedReason,
      hubAuditId: retrieval.auditId,
      answerPreview: guard.ok ? guard.sanitizedAnswer : null,
      citations: generated.citations,
      credits: creditsConsumed,
      tokensIn: generated.tokensIn,
      tokensOut: generated.tokensOut,
      latencyMs,
    });

    return {
      redacted_query: redacted,
      answer: guard.ok ? guard.sanitizedAnswer : null,
      outcome,
      handoff_reason: guard.blockedReason,
      citations: generated.citations.map((c) => ({
        document_id: c.documentId,
        title: c.title,
        ...(c.excerpt ? { excerpt: c.excerpt } : {}),
        ...(typeof c.score === 'number' ? { score: c.score } : {}),
      })),
      hits: retrieval.hits.map((h) => ({
        document_id: h.documentId,
        title: h.title,
        snippet: h.snippet,
        score: h.score,
        source: h.source,
      })),
      missing: retrieval.missing,
      hub_audit_id: retrieval.auditId,
      credits_consumed: creditsConsumed,
      latency_ms: latencyMs,
    };
  }

  /**
   * Nightly reconciliation comparing local `knowledge_documents` with remote Context Hub docs
   * and re-syncing any drifted or missing documents (T7.2.4, docs/21 §9).
   */
  async reconcileConnectedWorkspaces(): Promise<{ workspaces: number; resynced: number }> {
    const connected = await this.settingsRepo.listConnectedWorkspaces();
    let resynced = 0;

    for (const settings of connected) {
      const creds = await this.hubConnection.getDecryptedCredentials(settings.workspaceId);
      if (!creds) continue;

      try {
        const [localDocs, remoteDocs] = await Promise.all([
          this.docsRepo.listByWorkspace(settings.workspaceId),
          this.knowledgeProvider.listDocuments(creds),
        ]);
        const remoteByExt = new Set(
          remoteDocs.map((r) => r.externalId).filter((v): v is string => Boolean(v)),
        );
        const remoteById = new Set(remoteDocs.map((r) => r.hubDocumentId));

        for (const doc of localDocs) {
          if (doc.status === 'read_only_plan') continue;
          const existsRemotely =
            (doc.hubDocumentId && remoteById.has(doc.hubDocumentId)) ||
            remoteByExt.has(doc.externalId);
          if (!existsRemotely || doc.status === 'pending' || doc.status === 'error') {
            await this.syncDocumentInternal(settings.workspaceId, doc, null);
            resynced += 1;
          }
        }
      } catch (err) {
        this.logger.warn(
          { err, workspaceId: settings.workspaceId },
          'Nightly knowledge reconciliation failed for workspace',
        );
      }
    }

    return { workspaces: connected.length, resynced };
  }

  private async syncDocumentInternal(
    workspaceId: string,
    doc: KnowledgeDocumentEntity,
    actorUserId: string | null,
  ): Promise<KnowledgeDocumentEntity> {
    const creds = await this.hubConnection.getDecryptedCredentials(workspaceId);
    if (!creds) {
      return doc;
    }

    try {
      const res = await this.knowledgeProvider.upsert({
        credentials: creds,
        externalId: doc.externalId,
        hubDocumentId: doc.hubDocumentId,
        title: doc.title,
        body: doc.body,
        source: doc.source,
        format: doc.format,
        language: doc.language,
        sensitivity: doc.sensitivity,
        tags: doc.tags,
      });

      const updated =
        (await this.docsRepo.update(workspaceId, doc.id, {
          hubDocumentId: res.hubDocumentId,
          hubJobId: res.hubJobId,
          status: res.status,
          lastSyncedAt: res.status === 'synced' ? new Date() : doc.lastSyncedAt,
          error: null,
        })) ?? doc;

      this.events.emit(DOMAIN_EVENTS.AUDIT_RECORD, {
        actorType: actorUserId ? 'user' : 'system',
        actorId: actorUserId,
        action: 'ai.document.synced',
        entityType: 'knowledge_document',
        entityId: doc.id,
        changes: {
          before: null,
          after: { hub_document_id: res.hubDocumentId, status: res.status },
        },
      } satisfies AuditRecordEvent);

      return updated;
    } catch (err) {
      const errorMessage = err instanceof Error ? err.message : 'Sync to Context Hub failed';
      const failed =
        (await this.docsRepo.update(workspaceId, doc.id, {
          status: 'error',
          error: errorMessage,
        })) ?? doc;

      this.events.emit(DOMAIN_EVENTS.AI_KNOWLEDGE_SYNC_FAILED, {
        workspaceId,
        documentId: doc.id,
        title: doc.title,
        error: errorMessage,
      } satisfies AiKnowledgeSyncFailedEvent);

      return failed;
    }
  }
}
