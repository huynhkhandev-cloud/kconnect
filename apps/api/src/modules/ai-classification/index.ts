export { AiClassificationModule } from './ai-classification.module';
export { AiClassificationService } from './application/ai-classification.service';
export {
  LLM_HTTP_CLIENT,
  type ClassifyTicketInput,
  type LlmChatCompletionRequest,
  type LlmHttpClient,
  type TicketClassificationResult,
  type TicketClassifier,
} from './domain/ticket-classifier.port';
export {
  classifyByKeywords,
  detectLanguage,
  detectSentiment,
  redactPiiForLlm,
} from './domain/pii-redactor.util';
