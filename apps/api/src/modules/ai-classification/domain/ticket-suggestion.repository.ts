import type { TicketSuggestionStatus } from '@kconnect/shared';
import type { TicketSuggestionEntity } from './ticket-suggestion.entity';

export interface UpsertTicketSuggestionInput {
  ticketId: string;
  provider: TicketSuggestionEntity['provider'];
  status: TicketSuggestionStatus;
  suggestedCategoryId: string | null;
  suggestedCategoryName: string | null;
  suggestedPriority: TicketSuggestionEntity['suggestedPriority'];
  sentiment: TicketSuggestionEntity['sentiment'];
  language: TicketSuggestionEntity['language'];
  confidence: number;
  rationale: string;
  autoApplied: boolean;
}

export const TICKET_SUGGESTION_REPOSITORY = Symbol('TICKET_SUGGESTION_REPOSITORY');

export interface TicketSuggestionRepository {
  findByTicketId(ticketId: string): Promise<TicketSuggestionEntity | null>;
  upsertByTicketId(input: UpsertTicketSuggestionInput): Promise<TicketSuggestionEntity>;
  updateStatus(
    ticketId: string,
    status: TicketSuggestionStatus,
  ): Promise<TicketSuggestionEntity | null>;
}
