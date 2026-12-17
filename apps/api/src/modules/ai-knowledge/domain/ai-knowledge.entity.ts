import type {
  AiAnswerOutcome,
  AiGuardrails,
  AiMode,
  AiProviderType,
  HubConnectionStatus,
  KnowledgeDocumentFormat,
  KnowledgeDocumentSource,
  KnowledgeDocumentStatus,
  KnowledgeSensitivity,
} from '@kconnect/shared';
import type { Citation } from './knowledge-provider.port';

export const DEFAULT_AI_GUARDRAILS: AiGuardrails = {
  max_replies_per_ticket: 5,
  handoff_phrases: [
    'human',
    'agent',
    'representative',
    'speak to someone',
    'gặp nhân viên',
    'nhân viên hỗ trợ',
    'tư vấn viên',
    'người thật',
  ],
  banned_topics: [],
  signature: 'AI assistant',
  languages: ['vi', 'en'],
  min_hits: 1,
  max_output_chars: 1500,
};

export interface AiHubConnectionState {
  baseUrl: string | null;
  orgId: string | null;
  keyCiphertext: string | null;
  keyLast4: string | null;
  status: HubConnectionStatus;
  lastCheckedAt: Date | null;
  lastError: string | null;
  warnings: string[];
}

export interface AiSettingsEntity {
  id: string;
  workspaceId: string;
  mode: AiMode;
  channels: string[];
  provider: AiProviderType;
  hub: AiHubConnectionState;
  guardrails: AiGuardrails;
  updatedBy: string | null;
  createdAt: Date;
  updatedAt: Date;
  version: number;
}

export interface KnowledgeDocumentEntity {
  id: string;
  workspaceId: string;
  title: string;
  source: KnowledgeDocumentSource;
  format: KnowledgeDocumentFormat;
  language: 'vi' | 'en';
  body: string;
  bodyHash: string;
  externalId: string;
  hubDocumentId: string | null;
  hubJobId: string | null;
  status: KnowledgeDocumentStatus;
  sensitivity: KnowledgeSensitivity;
  tags: string[];
  sizeBytes: number;
  lastSyncedAt: Date | null;
  error: string | null;
  createdAt: Date;
  updatedAt: Date;
  version: number;
}

export interface AiAnswerEntity {
  id: string;
  workspaceId: string;
  ticketId: string | null;
  messageId: string;
  mode: AiMode;
  outcome: AiAnswerOutcome;
  handoffReason: string | null;
  hubAuditId: string | null;
  answerPreview: string | null;
  citations: Citation[];
  credits: number;
  tokensIn: number;
  tokensOut: number;
  latencyMs: number;
  createdAt: Date;
}
