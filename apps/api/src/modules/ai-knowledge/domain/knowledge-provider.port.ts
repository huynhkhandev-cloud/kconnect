import type {
  AiGuardrails,
  KnowledgeDocumentFormat,
  KnowledgeDocumentSource,
  KnowledgeSensitivity,
} from '@kconnect/shared';

export const KNOWLEDGE_PROVIDER = Symbol('KNOWLEDGE_PROVIDER');
export const ANSWER_GENERATOR = Symbol('ANSWER_GENERATOR');

export interface HubCredentials {
  workspaceId: string;
  baseUrl: string;
  orgId: string;
  apiKey: string;
}

export interface KnowledgeHit {
  documentId: string;
  title: string;
  snippet: string;
  score: number;
  source: string | null;
  provenance?: Record<string, unknown>;
}

export interface Citation {
  documentId: string;
  title: string;
  excerpt?: string;
  score?: number;
}

export interface QueryResult {
  hits: KnowledgeHit[];
  instructions: string[];
  facts: string[];
  missing: string[];
  auditId: string | null;
  diagnostics?: Record<string, unknown>;
}

export interface HubConnectResult {
  ok: boolean;
  warnings: string[];
  auditId: string | null;
  error?: string;
}

export interface UpsertKnowledgeInput {
  credentials: HubCredentials;
  externalId: string;
  hubDocumentId?: string | null;
  title: string;
  body: string;
  source: KnowledgeDocumentSource;
  format: KnowledgeDocumentFormat;
  language: 'vi' | 'en';
  sensitivity: KnowledgeSensitivity;
  tags: string[];
}

export interface UpsertKnowledgeResult {
  hubDocumentId: string;
  hubJobId: string | null;
  status: 'syncing' | 'synced';
}

export interface UploadKnowledgeFileInput {
  credentials: HubCredentials;
  externalId: string;
  filename: string;
  mimeType: string;
  buffer: Buffer;
  title: string;
  source: KnowledgeDocumentSource;
  language: 'vi' | 'en';
  sensitivity: KnowledgeSensitivity;
  tags: string[];
}

export interface KnowledgeJobStatus {
  jobId: string;
  status: 'queued' | 'running' | 'completed' | 'failed';
  documentId: string | null;
  error: string | null;
}

export interface RemoteKnowledgeDocSummary {
  hubDocumentId: string;
  externalId: string | null;
  title: string;
  updatedAt: string | null;
}

export interface ManagedOrgProvisionResult {
  orgId: string;
  apiKey: string;
  baseUrl: string;
}

export interface KnowledgeProvider {
  connect(credentials: HubCredentials): Promise<HubConnectResult>;
  upsert(input: UpsertKnowledgeInput): Promise<UpsertKnowledgeResult>;
  uploadFile(input: UploadKnowledgeFileInput): Promise<UpsertKnowledgeResult>;
  remove(credentials: HubCredentials, hubDocumentId: string): Promise<{ deleted: boolean }>;
  getJob(credentials: HubCredentials, jobId: string): Promise<KnowledgeJobStatus>;
  listDocuments(credentials: HubCredentials): Promise<RemoteKnowledgeDocSummary[]>;
  query(params: {
    credentials: HubCredentials;
    task: string;
    limit?: number;
    tokenBudget?: number;
    filters?: Record<string, unknown>;
  }): Promise<QueryResult>;
  recordAnswer(params: {
    credentials: HubCredentials;
    auditId: string;
    answer: string;
    metadata?: Record<string, unknown>;
  }): Promise<void>;
  provisionManagedOrg?(params: {
    workspaceId: string;
    workspaceSlug: string;
  }): Promise<ManagedOrgProvisionResult>;
  isCircuitOpen?(workspaceId: string): boolean;
}

export interface GenerateAnswerInput {
  question: string;
  history: Array<{ role: 'contact' | 'agent' | 'bot'; content: string }>;
  hits: KnowledgeHit[];
  instructions: string[];
  language: 'vi' | 'en';
  guardrails: AiGuardrails;
  mode: 'auto' | 'suggest' | 'test';
}

export interface GenerateAnswerResult {
  answer: string;
  citations: Citation[];
  tokensIn: number;
  tokensOut: number;
  provider: string;
}

export interface AnswerGenerator {
  generate(input: GenerateAnswerInput): Promise<GenerateAnswerResult>;
}
