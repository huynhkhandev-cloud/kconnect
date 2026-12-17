import type {
  AiAnswerOutcome,
  AiGuardrails,
  AiMode,
  AiProviderType,
  KnowledgeDocumentFormat,
  KnowledgeDocumentSource,
  KnowledgeDocumentStatus,
  KnowledgeSensitivity,
} from '@kconnect/shared';
import type {
  AiAnswerEntity,
  AiHubConnectionState,
  AiSettingsEntity,
  KnowledgeDocumentEntity,
} from './ai-knowledge.entity';
import type { Citation } from './knowledge-provider.port';

export const AI_SETTINGS_REPOSITORY = Symbol('AI_SETTINGS_REPOSITORY');
export const KNOWLEDGE_DOCUMENT_REPOSITORY = Symbol('KNOWLEDGE_DOCUMENT_REPOSITORY');
export const AI_ANSWER_REPOSITORY = Symbol('AI_ANSWER_REPOSITORY');

export interface UpsertAiSettingsPatch {
  mode?: AiMode;
  channels?: string[];
  provider?: AiProviderType;
  hub?: AiHubConnectionState;
  guardrails?: AiGuardrails;
  updatedBy?: string | null;
}

export interface AiSettingsRepository {
  findByWorkspaceId(workspaceId: string): Promise<AiSettingsEntity | null>;
  upsert(workspaceId: string, patch: UpsertAiSettingsPatch): Promise<AiSettingsEntity>;
  listConnectedWorkspaces(): Promise<AiSettingsEntity[]>;
}

export interface CreateKnowledgeDocumentInput {
  workspaceId: string;
  title: string;
  source: KnowledgeDocumentSource;
  format: KnowledgeDocumentFormat;
  language: 'vi' | 'en';
  body: string;
  bodyHash: string;
  externalId: string;
  sensitivity: KnowledgeSensitivity;
  tags: string[];
  sizeBytes: number;
  status?: KnowledgeDocumentStatus;
}

export interface UpdateKnowledgeDocumentPatch {
  title?: string;
  source?: KnowledgeDocumentSource;
  format?: KnowledgeDocumentFormat;
  language?: 'vi' | 'en';
  body?: string;
  bodyHash?: string;
  hubDocumentId?: string | null;
  hubJobId?: string | null;
  status?: KnowledgeDocumentStatus;
  sensitivity?: KnowledgeSensitivity;
  tags?: string[];
  sizeBytes?: number;
  lastSyncedAt?: Date | null;
  error?: string | null;
}

export interface KnowledgeDocumentRepository {
  create(input: CreateKnowledgeDocumentInput): Promise<KnowledgeDocumentEntity>;
  findById(workspaceId: string, id: string): Promise<KnowledgeDocumentEntity | null>;
  listByWorkspace(
    workspaceId: string,
    filter?: { status?: KnowledgeDocumentStatus; source?: KnowledgeDocumentSource },
  ): Promise<KnowledgeDocumentEntity[]>;
  countByWorkspace(workspaceId: string): Promise<number>;
  update(
    workspaceId: string,
    id: string,
    patch: UpdateKnowledgeDocumentPatch,
  ): Promise<KnowledgeDocumentEntity | null>;
  delete(workspaceId: string, id: string): Promise<boolean>;
  markAllPendingOnDisconnect(workspaceId: string): Promise<number>;
  lockExcessDocumentsReadOnly(workspaceId: string, limit: number): Promise<number>;
  restoreReadOnlyDocuments(workspaceId: string): Promise<number>;
}

export interface CreateAiAnswerInput {
  workspaceId: string;
  ticketId: string | null;
  messageId: string;
  mode: AiMode;
  outcome: AiAnswerOutcome;
  handoffReason?: string | null;
  hubAuditId?: string | null;
  answerPreview?: string | null;
  citations: Citation[];
  credits: number;
  tokensIn: number;
  tokensOut: number;
  latencyMs: number;
}

export interface AiAnswerAnalytics {
  total: number;
  sent: number;
  suggested: number;
  handoff: number;
  blocked: number;
  totalCredits: number;
  avgLatencyMs: number;
}

export interface AiAnswerRepository {
  createIdempotent(input: CreateAiAnswerInput): Promise<AiAnswerEntity>;
  findByMessageId(workspaceId: string, messageId: string): Promise<AiAnswerEntity | null>;
  countBotRepliesForTicket(workspaceId: string, ticketId: string): Promise<number>;
  listByWorkspace(
    workspaceId: string,
    filter?: { outcome?: AiAnswerOutcome; ticketId?: string; limit?: number },
  ): Promise<AiAnswerEntity[]>;
  summarizeAnalytics(workspaceId: string): Promise<AiAnswerAnalytics>;
}
