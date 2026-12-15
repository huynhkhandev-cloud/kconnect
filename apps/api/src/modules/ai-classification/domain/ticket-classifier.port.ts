import type {
  ClassifierProvider,
  TicketLanguage,
  TicketPriority,
  TicketSentiment,
} from '@kconnect/shared';

export interface ClassifierCategoryOption {
  id: string;
  name: string;
  slug: string;
}

export interface ClassifyTicketInput {
  ticketId: string;
  subject: string;
  message: string;
  categories: readonly ClassifierCategoryOption[];
}

export interface TicketClassificationResult {
  provider: ClassifierProvider;
  suggestedCategoryId: string | null;
  suggestedCategoryName: string | null;
  suggestedPriority: TicketPriority | null;
  sentiment: TicketSentiment;
  language: TicketLanguage;
  confidence: number;
  rationale: string;
}

export interface TicketClassifier {
  readonly key: ClassifierProvider;
  isAvailable?(): boolean;
  classify(input: ClassifyTicketInput): Promise<TicketClassificationResult>;
}

export const KEYWORD_CLASSIFIER = Symbol('KEYWORD_CLASSIFIER');
export const LLM_CLASSIFIER = Symbol('LLM_CLASSIFIER');
export const LLM_HTTP_CLIENT = Symbol('LLM_HTTP_CLIENT');

export interface LlmChatCompletionRequest {
  baseUrl: string;
  apiKey: string;
  model: string;
  systemPrompt: string;
  userPrompt: string;
  timeoutMs: number;
}

export interface LlmHttpClient {
  completeJson(req: LlmChatCompletionRequest): Promise<string>;
}
