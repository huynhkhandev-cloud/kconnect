import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { SettingsModule } from '../settings';
import { TicketsModule } from '../tickets';
import { AiClassificationService } from './application/ai-classification.service';
import {
  KEYWORD_CLASSIFIER,
  LLM_CLASSIFIER,
  LLM_HTTP_CLIENT,
} from './domain/ticket-classifier.port';
import { TICKET_SUGGESTION_REPOSITORY } from './domain/ticket-suggestion.repository';
import { KeywordClassifierAdapter } from './infrastructure/keyword-classifier.adapter';
import { FetchLlmHttpClient, LlmClassifierAdapter } from './infrastructure/llm-classifier.adapter';
import {
  TicketSuggestionDocument,
  TicketSuggestionSchema,
} from './infrastructure/schemas/ticket-suggestion.schema';
import { TicketSuggestionMongoRepository } from './infrastructure/ticket-suggestion.mongo-repository';
import { AiClassificationController } from './presentation/ai-classification.controller';

@Module({
  imports: [
    TicketsModule,
    SettingsModule,
    MongooseModule.forFeature([
      { name: TicketSuggestionDocument.name, schema: TicketSuggestionSchema },
    ]),
  ],
  controllers: [AiClassificationController],
  providers: [
    TicketSuggestionMongoRepository,
    {
      provide: TICKET_SUGGESTION_REPOSITORY,
      useExisting: TicketSuggestionMongoRepository,
    },
    FetchLlmHttpClient,
    {
      provide: LLM_HTTP_CLIENT,
      useExisting: FetchLlmHttpClient,
    },
    KeywordClassifierAdapter,
    {
      provide: KEYWORD_CLASSIFIER,
      useExisting: KeywordClassifierAdapter,
    },
    LlmClassifierAdapter,
    {
      provide: LLM_CLASSIFIER,
      useExisting: LlmClassifierAdapter,
    },
    AiClassificationService,
  ],
  exports: [AiClassificationService, KEYWORD_CLASSIFIER, LLM_CLASSIFIER],
})
export class AiClassificationModule {}
