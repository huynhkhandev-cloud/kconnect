import type {
  ClassifierProvider,
  TicketLanguage,
  TicketPriority,
  TicketSentiment,
  TicketSuggestionStatus,
} from '@kconnect/shared';

export interface TicketSuggestionEntity {
  id: string;
  ticketId: string;
  provider: ClassifierProvider;
  status: TicketSuggestionStatus;
  suggestedCategoryId: string | null;
  suggestedCategoryName: string | null;
  suggestedPriority: TicketPriority | null;
  sentiment: TicketSentiment;
  language: TicketLanguage;
  confidence: number;
  rationale: string;
  autoApplied: boolean;
  createdAt: Date;
  updatedAt: Date;
}
