import { Injectable } from '@nestjs/common';
import { AppConfigService } from '../../../../common/config/app-config.service';
import { AppError } from '../../../../common/errors/app-error.util';
import type {
  HubConnectResult,
  HubCredentials,
  KnowledgeHit,
  KnowledgeJobStatus,
  KnowledgeProvider,
  ManagedOrgProvisionResult,
  QueryResult,
  RemoteKnowledgeDocSummary,
  UploadKnowledgeFileInput,
  UpsertKnowledgeInput,
  UpsertKnowledgeResult,
} from '../../domain/knowledge-provider.port';
import { ContextHubClient } from './context-hub.client';

interface HubRawDocumentHit {
  id?: string;
  documentId?: string;
  title?: string;
  snippet?: string;
  content?: string;
  body?: string;
  score?: number;
  source?: string;
  provenance?: Record<string, unknown>;
}

interface HubRawQueryResponse {
  documents?: HubRawDocumentHit[];
  instructions?: Array<string | { content?: string; text?: string }>;
  facts?: Array<string | { content?: string; text?: string }>;
  missing?: string[];
  auditId?: string;
  diagnostics?: Record<string, unknown>;
}

interface HubRawIngestResponse {
  id?: string;
  documentId?: string;
  jobId?: string;
  job?: { id?: string };
  status?: string;
}

interface HubRawJobResponse {
  id?: string;
  status?: string;
  documentId?: string;
  error?: string | null;
}

interface HubRawListDocsResponse {
  items?: Array<{ id?: string; externalId?: string; title?: string; updatedAt?: string }>;
  documents?: Array<{ id?: string; externalId?: string; title?: string; updatedAt?: string }>;
}

function encodeOrg(orgId: string): string {
  return encodeURIComponent(orgId.trim());
}

function extractTextItems(
  items: Array<string | { content?: string; text?: string }> | undefined,
): string[] {
  if (!Array.isArray(items)) return [];
  return items
    .map((item) => (typeof item === 'string' ? item : (item.content ?? item.text ?? '')))
    .map((s) => s.trim())
    .filter(Boolean);
}

/**
 * Trizy Context Hub adapter implementing `KnowledgeProvider` (S7.1 / T7.1.4 & T7.6.4).
 * All Context Hub REST specifics stay strictly encapsulated inside `infrastructure/context-hub/`.
 */
@Injectable()
export class ContextHubKnowledgeProvider implements KnowledgeProvider {
  constructor(
    private readonly client: ContextHubClient,
    private readonly config: AppConfigService,
  ) {}

  isCircuitOpen(workspaceId: string): boolean {
    return this.client.isCircuitOpen(workspaceId);
  }

  async connect(credentials: HubCredentials): Promise<HubConnectResult> {
    const warnings: string[] = [];
    const res = await this.client.request<HubRawQueryResponse>({
      workspaceId: credentials.workspaceId,
      baseUrl: credentials.baseUrl,
      path: `/api/v1/organizations/${encodeOrg(credentials.orgId)}/context/query`,
      method: 'POST',
      apiKey: credentials.apiKey,
      timeoutKind: 'query',
      maxRetries: 1,
      body: {
        task: 'KConnect connection verification dry-run',
        limit: 1,
        tokenBudget: 256,
      },
    });

    // Check least-privilege scope warning if hub returns granted scopes header (docs/21 §8)
    const scopesHeader = res.headers.get('x-org-key-scopes') ?? '';
    if (scopesHeader.includes('org:manage')) {
      warnings.push(
        'This API key includes org:manage scope; use a least-privilege key with only context:query and ingest:write.',
      );
    }

    return {
      ok: true,
      warnings,
      auditId: res.data?.auditId ?? null,
    };
  }

  async upsert(input: UpsertKnowledgeInput): Promise<UpsertKnowledgeResult> {
    const org = encodeOrg(input.credentials.orgId);
    const isPatch = Boolean(input.hubDocumentId);
    const path = isPatch
      ? `/api/v1/organizations/${org}/documents/${encodeURIComponent(input.hubDocumentId!)}`
      : `/api/v1/organizations/${org}/documents`;

    const res = await this.client.request<HubRawIngestResponse>({
      workspaceId: input.credentials.workspaceId,
      baseUrl: input.credentials.baseUrl,
      path,
      method: isPatch ? 'PATCH' : 'POST',
      apiKey: input.credentials.apiKey,
      timeoutKind: 'ingest',
      body: {
        source: input.source,
        origin: 'kconnect',
        externalId: input.externalId,
        title: input.title,
        body: input.body,
        language: input.language,
        format: input.format,
        sensitivity: input.sensitivity,
        tags: input.tags,
        hold: false,
      },
    });

    const hubDocumentId =
      res.data?.documentId ?? res.data?.id ?? input.hubDocumentId ?? input.externalId;
    const hubJobId = res.data?.jobId ?? res.data?.job?.id ?? null;
    const status = res.status === 202 || hubJobId ? 'syncing' : 'synced';

    return { hubDocumentId, hubJobId, status };
  }

  async uploadFile(input: UploadKnowledgeFileInput): Promise<UpsertKnowledgeResult> {
    const org = encodeOrg(input.credentials.orgId);
    const form = new FormData();
    const bytes = new Uint8Array(input.buffer);
    form.append('file', new Blob([bytes], { type: input.mimeType }), input.filename);
    form.append('title', input.title);
    form.append('source', input.source);
    form.append('origin', 'kconnect');
    form.append('externalId', input.externalId);
    form.append('language', input.language);
    form.append('sensitivity', input.sensitivity);
    if (input.tags.length > 0) {
      form.append('tags', JSON.stringify(input.tags));
    }

    const res = await this.client.request<HubRawIngestResponse>({
      workspaceId: input.credentials.workspaceId,
      baseUrl: input.credentials.baseUrl,
      path: `/api/v1/organizations/${org}/documents/upload`,
      method: 'POST',
      apiKey: input.credentials.apiKey,
      timeoutKind: 'ingest',
      formData: form,
    });

    const hubDocumentId = res.data?.documentId ?? res.data?.id ?? input.externalId;
    const hubJobId = res.data?.jobId ?? res.data?.job?.id ?? null;
    return {
      hubDocumentId,
      hubJobId,
      status: res.status === 202 || hubJobId ? 'syncing' : 'synced',
    };
  }

  async remove(credentials: HubCredentials, hubDocumentId: string): Promise<{ deleted: boolean }> {
    const org = encodeOrg(credentials.orgId);
    try {
      await this.client.request({
        workspaceId: credentials.workspaceId,
        baseUrl: credentials.baseUrl,
        path: `/api/v1/organizations/${org}/documents/${encodeURIComponent(hubDocumentId)}`,
        method: 'DELETE',
        apiKey: credentials.apiKey,
        timeoutKind: 'query',
        maxRetries: 0,
      });
      return { deleted: true };
    } catch {
      // Fallback when hub does not yet expose DELETE /documents/:id (docs/21 §1 item 5 / T7.6.3):
      // put document on hold so it is excluded from retrieval until hub delete ships.
      try {
        await this.client.request({
          workspaceId: credentials.workspaceId,
          baseUrl: credentials.baseUrl,
          path: `/api/v1/organizations/${org}/documents/${encodeURIComponent(hubDocumentId)}`,
          method: 'PATCH',
          apiKey: credentials.apiKey,
          timeoutKind: 'query',
          maxRetries: 0,
          body: { hold: true },
        });
        return { deleted: false };
      } catch {
        return { deleted: false };
      }
    }
  }

  async getJob(credentials: HubCredentials, jobId: string): Promise<KnowledgeJobStatus> {
    const org = encodeOrg(credentials.orgId);
    const res = await this.client.request<HubRawJobResponse>({
      workspaceId: credentials.workspaceId,
      baseUrl: credentials.baseUrl,
      path: `/api/v1/organizations/${org}/jobs/${encodeURIComponent(jobId)}`,
      method: 'GET',
      apiKey: credentials.apiKey,
      timeoutKind: 'query',
      maxRetries: 1,
    });

    const rawStatus = (res.data?.status ?? 'completed').toLowerCase();
    const status: KnowledgeJobStatus['status'] =
      rawStatus === 'failed' || rawStatus === 'error'
        ? 'failed'
        : rawStatus === 'running' || rawStatus === 'processing'
          ? 'running'
          : rawStatus === 'queued' || rawStatus === 'pending'
            ? 'queued'
            : 'completed';

    return {
      jobId: res.data?.id ?? jobId,
      status,
      documentId: res.data?.documentId ?? null,
      error: res.data?.error ?? null,
    };
  }

  async listDocuments(credentials: HubCredentials): Promise<RemoteKnowledgeDocSummary[]> {
    const org = encodeOrg(credentials.orgId);
    const res = await this.client.request<HubRawListDocsResponse>({
      workspaceId: credentials.workspaceId,
      baseUrl: credentials.baseUrl,
      path: `/api/v1/organizations/${org}/documents`,
      method: 'GET',
      apiKey: credentials.apiKey,
      timeoutKind: 'query',
      maxRetries: 1,
    });

    const list = res.data?.items ?? res.data?.documents ?? [];
    return list
      .filter((d) => Boolean(d.id))
      .map((d) => ({
        hubDocumentId: String(d.id),
        externalId: d.externalId ?? null,
        title: d.title ?? 'Untitled',
        updatedAt: d.updatedAt ?? null,
      }));
  }

  async query(params: {
    credentials: HubCredentials;
    task: string;
    limit?: number;
    tokenBudget?: number;
    filters?: Record<string, unknown>;
  }): Promise<QueryResult> {
    const org = encodeOrg(params.credentials.orgId);
    const res = await this.client.request<HubRawQueryResponse>({
      workspaceId: params.credentials.workspaceId,
      baseUrl: params.credentials.baseUrl,
      path: `/api/v1/organizations/${org}/context/query`,
      method: 'POST',
      apiKey: params.credentials.apiKey,
      timeoutKind: 'query',
      body: {
        task: params.task,
        limit: params.limit ?? 8,
        tokenBudget: params.tokenBudget ?? 4000,
        ...(params.filters ? { filters: params.filters } : {}),
      },
    });

    const rawDocs = Array.isArray(res.data?.documents) ? res.data.documents : [];
    const hits: KnowledgeHit[] = rawDocs.map((doc, idx) => ({
      documentId: doc.documentId ?? doc.id ?? `hit-${idx + 1}`,
      title: doc.title ?? 'Knowledge Document',
      snippet: (doc.snippet ?? doc.content ?? doc.body ?? '').trim(),
      score: typeof doc.score === 'number' ? doc.score : 0.75,
      source: doc.source ?? null,
      provenance: doc.provenance,
    }));

    return {
      hits,
      instructions: extractTextItems(res.data?.instructions),
      facts: extractTextItems(res.data?.facts),
      missing: Array.isArray(res.data?.missing) ? res.data.missing : [],
      auditId: res.data?.auditId ?? null,
      diagnostics: res.data?.diagnostics,
    };
  }

  async recordAnswer(params: {
    credentials: HubCredentials;
    auditId: string;
    answer: string;
    metadata?: Record<string, unknown>;
  }): Promise<void> {
    const org = encodeOrg(params.credentials.orgId);
    await this.client.request({
      workspaceId: params.credentials.workspaceId,
      baseUrl: params.credentials.baseUrl,
      path: `/api/v1/organizations/${org}/memory/outputs`,
      method: 'POST',
      apiKey: params.credentials.apiKey,
      timeoutKind: 'query',
      maxRetries: 1,
      body: {
        auditId: params.auditId,
        answer: params.answer,
        metadata: params.metadata ?? {},
      },
    });
  }

  /**
   * Managed-mode provisioning adapter (T7.6.4): calls Context Hub's service provisioning API
   * when `CONTEXT_HUB_PROVISIONING_TOKEN` is configured.
   */
  async provisionManagedOrg(params: {
    workspaceId: string;
    workspaceSlug: string;
  }): Promise<ManagedOrgProvisionResult> {
    const token = this.config.get('CONTEXT_HUB_PROVISIONING_TOKEN');
    if (!token) {
      throw new AppError(
        'service_unavailable',
        'Managed Context Hub provisioning is not configured; connect your own hub org in BYO mode',
      );
    }

    const baseUrl = this.config.get('CONTEXT_HUB_BASE_URL');
    const res = await this.client.request<{ orgId?: string; apiKey?: string }>({
      workspaceId: params.workspaceId,
      baseUrl,
      path: '/api/v1/service/organizations/provision',
      method: 'POST',
      apiKey: token,
      timeoutKind: 'ingest',
      maxRetries: 1,
      body: {
        externalWorkspaceId: params.workspaceId,
        slug: `kconnect-${params.workspaceSlug}`,
        scopes: ['context:query', 'ingest:write', 'memory:write'],
      },
    });

    if (!res.data?.orgId || !res.data?.apiKey) {
      throw new AppError('service_unavailable', 'Context Hub provisioning response was incomplete');
    }

    return {
      orgId: res.data.orgId,
      apiKey: res.data.apiKey,
      baseUrl,
    };
  }
}
