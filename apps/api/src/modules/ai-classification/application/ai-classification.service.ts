import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import type {
  ClassifierMode,
  ClassifierProvider,
  TicketSuggestionResponse,
} from '@kconnect/shared';
import type { AuthenticatedUser } from '../../../common/auth/auth-user.types';
import { getPermissionsForRole } from '../../../common/auth/permission-matrix.constants';
import {
  ENTITLEMENT_SERVICE,
  type EntitlementServicePort,
} from '../../../common/billing/entitlement.port';
import { AppError } from '../../../common/errors/app-error.util';
import {
  DOMAIN_EVENTS,
  type TicketCreatedEvent,
} from '../../../common/events/domain-events.constants';
import { AppSettingsService, CATEGORY_REPOSITORY, type CategoryRepository } from '../../settings';
import { TICKET_REPOSITORY, TicketsService, type TicketRepository } from '../../tickets';
import {
  KEYWORD_CLASSIFIER,
  LLM_CLASSIFIER,
  type TicketClassificationResult,
  type TicketClassifier,
} from '../domain/ticket-classifier.port';
import type { TicketSuggestionEntity } from '../domain/ticket-suggestion.entity';
import {
  TICKET_SUGGESTION_REPOSITORY,
  type TicketSuggestionRepository,
} from '../domain/ticket-suggestion.repository';

const DEFAULT_AUTO_APPLY_THRESHOLD = 0.85;

function presentSuggestion(entity: TicketSuggestionEntity): TicketSuggestionResponse {
  return {
    id: entity.id,
    ticket_id: entity.ticketId,
    provider: entity.provider,
    status: entity.status,
    suggested_category_id: entity.suggestedCategoryId,
    suggested_category_name: entity.suggestedCategoryName,
    suggested_priority: entity.suggestedPriority,
    sentiment: entity.sentiment,
    language: entity.language,
    confidence: entity.confidence,
    rationale: entity.rationale,
    auto_applied: entity.autoApplied,
    created_at: entity.createdAt.toISOString(),
    updated_at: entity.updatedAt.toISOString(),
  };
}

@Injectable()
export class AiClassificationService {
  private readonly logger = new Logger(AiClassificationService.name);

  constructor(
    @Inject(TICKET_SUGGESTION_REPOSITORY)
    private readonly suggestionRepo: TicketSuggestionRepository,
    @Inject(TICKET_REPOSITORY)
    private readonly ticketRepo: TicketRepository,
    @Inject(CATEGORY_REPOSITORY)
    private readonly categoryRepo: CategoryRepository,
    private readonly ticketsService: TicketsService,
    private readonly appSettings: AppSettingsService,
    @Inject(KEYWORD_CLASSIFIER)
    private readonly keywordClassifier: TicketClassifier,
    @Inject(LLM_CLASSIFIER)
    private readonly llmClassifier: TicketClassifier,
    @Optional()
    @Inject(ENTITLEMENT_SERVICE)
    private readonly entitlements?: EntitlementServicePort,
  ) {}

  @OnEvent(DOMAIN_EVENTS.TICKET_CREATED)
  async handleTicketCreated(event: TicketCreatedEvent): Promise<void> {
    try {
      await this.classifyTicket(event.ticketId);
    } catch (err) {
      this.logger.warn(
        { err, ticket_id: event.ticketId },
        'Background ticket classification failed (non-fatal)',
      );
    }
  }

  async classifyTicket(ticketId: string): Promise<TicketSuggestionResponse> {
    const ticket = await this.ticketRepo.findById(ticketId);
    if (!ticket) {
      throw new AppError('ticket_not_found', 'Ticket not found');
    }

    await this.entitlements?.consume('ai_credits', 1, {
      idempotencyKey: `ai_classify:${ticketId}`,
      refType: 'ticket',
      refId: ticketId,
    });

    const [categories, providerSetting, modeSetting, threshold] = await Promise.all([
      this.categoryRepo.findAll(false),
      this.appSettings.getValue<ClassifierProvider>('ai.classifier_provider', 'keyword'),
      this.appSettings.getValue<ClassifierMode>('ai.classifier_mode', 'suggest_only'),
      this.appSettings.getValue<number>('ai.auto_apply_threshold', DEFAULT_AUTO_APPLY_THRESHOLD),
    ]);

    const classifyInput = {
      ticketId: ticket.id,
      subject: ticket.subject,
      message: ticket.lastMessagePreview,
      categories: categories.map((c) => ({ id: c.id, name: c.name, slug: c.slug })),
    };

    let result: TicketClassificationResult;
    if (providerSetting === 'llm' && (this.llmClassifier.isAvailable?.() ?? true)) {
      try {
        result = await this.llmClassifier.classify(classifyInput);
      } catch (err) {
        this.logger.warn(
          { err, ticket_id: ticketId },
          'LLM classification failed or rate-limited; falling back to keyword classifier',
        );
        result = await this.keywordClassifier.classify(classifyInput);
      }
    } else {
      result = await this.keywordClassifier.classify(classifyInput);
    }

    const shouldAutoApply =
      modeSetting === 'auto_apply' &&
      result.confidence >= threshold &&
      (result.suggestedCategoryId !== null || result.suggestedPriority !== null);

    if (shouldAutoApply) {
      const systemActor: AuthenticatedUser = {
        id: ticket.id,
        role: 'admin',
        sid: 'system:ai-classifier',
        permissions: getPermissionsForRole('admin'),
        teamMemberships: [],
      };
      const patch: {
        category_id?: string | null;
        priority?: TicketClassificationResult['suggestedPriority'] & string;
      } = {};
      if (result.suggestedCategoryId && !ticket.categoryId) {
        patch.category_id = result.suggestedCategoryId;
      }
      if (result.suggestedPriority) {
        patch.priority = result.suggestedPriority;
      }
      if (Object.keys(patch).length > 0) {
        await this.ticketsService.updateTicket(systemActor, ticket.id, patch);
      }
    }

    const saved = await this.suggestionRepo.upsertByTicketId({
      ticketId: ticket.id,
      provider: result.provider,
      status: shouldAutoApply ? 'applied' : 'pending',
      suggestedCategoryId: result.suggestedCategoryId,
      suggestedCategoryName: result.suggestedCategoryName,
      suggestedPriority: result.suggestedPriority,
      sentiment: result.sentiment,
      language: result.language,
      confidence: result.confidence,
      rationale: result.rationale,
      autoApplied: shouldAutoApply,
    });

    return presentSuggestion(saved);
  }

  async getSuggestionForTicket(
    actor: AuthenticatedUser,
    ticketId: string,
  ): Promise<TicketSuggestionResponse | null> {
    await this.ticketsService.getVisibleTicketEntity(actor, ticketId);
    const existing = await this.suggestionRepo.findByTicketId(ticketId);
    return existing ? presentSuggestion(existing) : null;
  }

  async reclassifyForActor(
    actor: AuthenticatedUser,
    ticketId: string,
  ): Promise<TicketSuggestionResponse> {
    await this.ticketsService.getVisibleTicketEntity(actor, ticketId);
    return this.classifyTicket(ticketId);
  }

  async applySuggestion(
    actor: AuthenticatedUser,
    ticketId: string,
  ): Promise<TicketSuggestionResponse> {
    await this.ticketsService.getVisibleTicketEntity(actor, ticketId);
    const suggestion = await this.suggestionRepo.findByTicketId(ticketId);
    if (!suggestion) {
      throw new AppError('not_found', 'No classification suggestion available for this ticket');
    }

    const patch: {
      category_id?: string | null;
      priority?: NonNullable<TicketSuggestionEntity['suggestedPriority']>;
    } = {};
    if (suggestion.suggestedCategoryId) {
      patch.category_id = suggestion.suggestedCategoryId;
    }
    if (suggestion.suggestedPriority) {
      patch.priority = suggestion.suggestedPriority;
    }

    if (Object.keys(patch).length > 0) {
      await this.ticketsService.updateTicket(actor, ticketId, patch);
    }

    const updated = await this.suggestionRepo.updateStatus(ticketId, 'applied');
    return presentSuggestion(updated ?? { ...suggestion, status: 'applied' });
  }

  async dismissSuggestion(
    actor: AuthenticatedUser,
    ticketId: string,
  ): Promise<TicketSuggestionResponse> {
    await this.ticketsService.getVisibleTicketEntity(actor, ticketId);
    const updated = await this.suggestionRepo.updateStatus(ticketId, 'dismissed');
    if (!updated) {
      throw new AppError('not_found', 'No classification suggestion available for this ticket');
    }
    return presentSuggestion(updated);
  }
}
