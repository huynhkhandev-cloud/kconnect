import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { EventEmitter2, OnEvent } from '@nestjs/event-emitter';
import type {
  AiAnswerLogDto,
  ListAiAnswersQuery,
  SuggestTicketReplyResponse,
} from '@kconnect/shared';
import type { AuthenticatedUser } from '../../../common/auth/auth-user.types';
import {
  ENTITLEMENT_SERVICE,
  type EntitlementServicePort,
} from '../../../common/billing/entitlement.port';
import { AppError } from '../../../common/errors/app-error.util';
import {
  DOMAIN_EVENTS,
  type AiAnswerEventPayload,
  type MessageCreatedEvent,
} from '../../../common/events/domain-events.constants';
import { TenantContext } from '../../../common/tenancy/tenant-context.util';
import { BusinessHoursService, isOpenAt } from '../../settings';
import {
  TICKET_MESSAGE_REPOSITORY,
  TICKET_REPOSITORY,
  type TicketMessageRepository,
  type TicketRepository,
} from '../../tickets';
import type { AiAnswerEntity } from '../domain/ai-knowledge.entity';
import { AI_ANSWER_REPOSITORY, type AiAnswerRepository } from '../domain/ai-knowledge.repository';
import { evaluateAutoReplyPolicy } from '../domain/auto-reply-policy.util';
import {
  ANSWER_GENERATOR,
  KNOWLEDGE_PROVIDER,
  type AnswerGenerator,
  type Citation,
  type KnowledgeProvider,
} from '../domain/knowledge-provider.port';
import { applyOutputGuardrails } from '../domain/output-guardrails.util';
import { buildHubTaskQuery } from '../domain/pii-redactor.util';
import { AiHubConnectionService } from './ai-hub-connection.service';

export function presentAiAnswer(entity: AiAnswerEntity): AiAnswerLogDto {
  return {
    id: entity.id,
    workspace_id: entity.workspaceId,
    ticket_id: entity.ticketId,
    message_id: entity.messageId,
    mode: entity.mode,
    outcome: entity.outcome,
    handoff_reason: entity.handoffReason,
    hub_audit_id: entity.hubAuditId,
    answer_preview: entity.answerPreview,
    citations: entity.citations.map((c) => ({
      document_id: c.documentId,
      title: c.title,
      ...(c.excerpt ? { excerpt: c.excerpt } : {}),
      ...(typeof c.score === 'number' ? { score: c.score } : {}),
    })),
    credits: entity.credits,
    tokens_in: entity.tokensIn,
    tokens_out: entity.tokensOut,
    latency_ms: entity.latencyMs,
    created_at: entity.createdAt.toISOString(),
  };
}

@Injectable()
export class AutoReplyService {
  private readonly logger = new Logger(AutoReplyService.name);

  constructor(
    @Inject(AI_ANSWER_REPOSITORY)
    private readonly answerRepo: AiAnswerRepository,
    @Inject(KNOWLEDGE_PROVIDER)
    private readonly knowledgeProvider: KnowledgeProvider,
    @Inject(ANSWER_GENERATOR)
    private readonly answerGenerator: AnswerGenerator,
    @Inject(TICKET_REPOSITORY)
    private readonly ticketRepo: TicketRepository,
    @Inject(TICKET_MESSAGE_REPOSITORY)
    private readonly messageRepo: TicketMessageRepository,
    private readonly hubConnection: AiHubConnectionService,
    private readonly events: EventEmitter2,
    @Optional()
    private readonly businessHours?: BusinessHoursService,
    @Optional()
    @Inject(ENTITLEMENT_SERVICE)
    private readonly entitlements?: EntitlementServicePort,
  ) {}

  /**
   * Orchestrates AI auto-reply / suggest / handoff on every inbound customer message (T7.3.5–T7.3.7).
   * Never throws back into inbound chat — hub outages gracefully fall through to normal routing.
   */
  @OnEvent(DOMAIN_EVENTS.MESSAGE_CREATED)
  async handleInboundCustomerMessage(event: MessageCreatedEvent): Promise<void> {
    if (event.senderType !== 'contact' || event.isInternal || event.type !== 'text') {
      return;
    }

    const workspaceId = TenantContext.get()?.workspaceId;
    if (!workspaceId) {
      return;
    }

    try {
      await this.processContactMessage(workspaceId, event);
    } catch (err) {
      this.logger.warn(
        { err, workspaceId, ticketId: event.ticketId, messageId: event.messageId },
        'AutoReplyService failed (non-fatal; ticket remains on normal routing)',
      );
    }
  }

  async processContactMessage(
    workspaceId: string,
    event: Pick<MessageCreatedEvent, 'ticketId' | 'messageId' | 'content' | 'contactId'>,
  ): Promise<AiAnswerEntity | null> {
    const startMs = Date.now();
    const existingAnswer = await this.answerRepo.findByMessageId(workspaceId, event.messageId);
    if (existingAnswer) {
      return existingAnswer;
    }

    const settings = await this.hubConnection.getOrCreateSettings(workspaceId);
    if (settings.mode === 'off') {
      return null;
    }

    const ticket = await this.ticketRepo.findById(event.ticketId);
    if (!ticket) {
      return null;
    }

    const priorAnswers = await this.answerRepo.listByWorkspace(workspaceId, {
      ticketId: ticket.id,
      limit: 50,
    });
    const hasHandedOff = priorAnswers.some((a) => a.outcome === 'handoff');
    const botReplyCount = priorAnswers.filter((a) => a.outcome === 'sent').length;

    let planAllowsAutoReply = true;
    let planAllowsSuggest = true;
    if (this.entitlements) {
      const resolved = await this.entitlements.get(workspaceId);
      if (resolved.enforced) {
        planAllowsAutoReply = resolved.values.ai_auto_reply === true;
        planAllowsSuggest = resolved.values.ai_suggest_replies === true;
      }
    }

    let isWithinBusinessHours = true;
    if (settings.mode === 'auto_outside_hours' && this.businessHours) {
      try {
        const schedules = await this.businessHours.listAll();
        const primary = schedules.find((s) => s.isDefault) ?? schedules[0];
        if (primary) {
          isWithinBusinessHours = isOpenAt(new Date(), primary);
        }
      } catch {
        isWithinBusinessHours = true;
      }
    }

    const decision = evaluateAutoReplyPolicy({
      mode: settings.mode,
      planAllowsAutoReply,
      planAllowsSuggest,
      hubStatus: settings.hub.status,
      circuitBreakerOpen: this.knowledgeProvider.isCircuitOpen?.(workspaceId) ?? false,
      channelId: ticket.channelId,
      optedInChannelIds: settings.channels,
      isWithinBusinessHours,
      ticketStatus: ticket.status,
      ticketAssigneeId: ticket.assigneeId,
      ticketAiState: hasHandedOff ? 'handoff' : botReplyCount > 0 ? 'active' : 'none',
      botReplyCountOnTicket: botReplyCount,
      customerMessage: event.content,
      guardrails: settings.guardrails,
    });

    if (decision.action === 'skip') {
      return null;
    }

    if (decision.action === 'handoff') {
      return this.executeHandoff({
        workspaceId,
        ticketId: ticket.id,
        contactId: ticket.contactId,
        teamId: ticket.teamId,
        assigneeId: ticket.assigneeId,
        messageId: event.messageId,
        mode: settings.mode,
        reason: decision.reason,
        questionSummary: event.content.slice(0, 240),
        citations: [],
        hubAuditId: null,
        credits: 0,
        latencyMs: Date.now() - startMs,
        language: settings.guardrails.languages[0] ?? 'vi',
      });
    }

    const creds = await this.hubConnection.getDecryptedCredentials(workspaceId);
    if (!creds) {
      return null;
    }

    // Build PII-redacted task query and retrieve context from Context Hub
    const { redacted } = buildHubTaskQuery({
      subject: ticket.subject,
      latestMessage: event.content,
    });

    const retrieval = await this.knowledgeProvider.query({
      credentials: creds,
      task: redacted,
      limit: 8,
      tokenBudget: 4000,
    });

    const hasEnoughContext =
      retrieval.hits.length >= settings.guardrails.min_hits &&
      retrieval.hits.some((h) => h.snippet.trim().length > 0);

    if (!hasEnoughContext) {
      if (decision.action === 'auto_reply') {
        return this.executeHandoff({
          workspaceId,
          ticketId: ticket.id,
          contactId: ticket.contactId,
          teamId: ticket.teamId,
          assigneeId: ticket.assigneeId,
          messageId: event.messageId,
          mode: settings.mode,
          reason: 'no_grounded_knowledge_hits',
          questionSummary: redacted.slice(0, 240),
          citations: [],
          hubAuditId: retrieval.auditId,
          credits: 0,
          latencyMs: Date.now() - startMs,
          language: settings.guardrails.languages[0] ?? 'vi',
        });
      }
      return null;
    }

    // Consume 1 ai_credit atomically (idempotencyKey = message_id); if exhausted -> handoff!
    let creditsConsumed = 0;
    if (this.entitlements) {
      try {
        await this.entitlements.consume('ai_credits', 1, {
          workspaceId,
          idempotencyKey: `ai_reply:${event.messageId}`,
          refType: 'ticket_message',
          refId: event.messageId,
        });
        creditsConsumed = 1;
      } catch (err) {
        if (err instanceof AppError && err.code === 'quota_exceeded') {
          return this.executeHandoff({
            workspaceId,
            ticketId: ticket.id,
            contactId: ticket.contactId,
            teamId: ticket.teamId,
            assigneeId: ticket.assigneeId,
            messageId: event.messageId,
            mode: settings.mode,
            reason: 'ai_credits_exhausted',
            questionSummary: redacted.slice(0, 240),
            citations: retrieval.hits.slice(0, 3).map((h) => ({
              documentId: h.documentId,
              title: h.title,
            })),
            hubAuditId: retrieval.auditId,
            credits: 0,
            latencyMs: Date.now() - startMs,
            language: settings.guardrails.languages[0] ?? 'vi',
          });
        }
        throw err;
      }
    }

    const language =
      (ticket.sourceMeta.language === 'en' ? 'en' : settings.guardrails.languages[0]) ?? 'vi';
    const generated = await this.answerGenerator.generate({
      question: redacted,
      history: [],
      hits: retrieval.hits,
      instructions: retrieval.instructions,
      language,
      guardrails: settings.guardrails,
      mode: decision.action === 'auto_reply' ? 'auto' : 'suggest',
    });

    const guard = applyOutputGuardrails({
      answer: generated.answer,
      citations: generated.citations,
      guardrails: settings.guardrails,
      requireCitations: true,
    });

    if (!guard.ok) {
      if (decision.action === 'auto_reply') {
        return this.executeHandoff({
          workspaceId,
          ticketId: ticket.id,
          contactId: ticket.contactId,
          teamId: ticket.teamId,
          assigneeId: ticket.assigneeId,
          messageId: event.messageId,
          mode: settings.mode,
          reason: guard.blockedReason ?? 'output_guardrail_blocked',
          questionSummary: redacted.slice(0, 240),
          citations: generated.citations,
          hubAuditId: retrieval.auditId,
          credits: creditsConsumed,
          latencyMs: Date.now() - startMs,
          language,
        });
      }
      return this.answerRepo.createIdempotent({
        workspaceId,
        ticketId: ticket.id,
        messageId: event.messageId,
        mode: settings.mode,
        outcome: 'blocked',
        handoffReason: guard.blockedReason,
        hubAuditId: retrieval.auditId,
        answerPreview: null,
        citations: generated.citations,
        credits: creditsConsumed,
        tokensIn: generated.tokensIn,
        tokensOut: generated.tokensOut,
        latencyMs: Date.now() - startMs,
      });
    }

    const latencyMs = Date.now() - startMs;

    if (decision.action === 'auto_reply') {
      const { message: botMessage } = await this.messageRepo.createIdempotent({
        ticketId: ticket.id,
        senderType: 'bot',
        senderId: null,
        type: 'text',
        content: guard.sanitizedAnswer,
        isInternal: false,
        mentionUserIds: [],
        attachmentIds: [],
        clientMessageId: `ai_bot:${event.messageId}`,
        metadata: {
          ai_generated: true,
          ai_label: settings.guardrails.signature || 'AI assistant',
          hub_audit_id: retrieval.auditId,
          citations: generated.citations.map((c) => ({
            document_id: c.documentId,
            title: c.title,
          })),
        },
      });

      this.events.emit(DOMAIN_EVENTS.MESSAGE_CREATED, {
        ticketId: ticket.id,
        teamId: ticket.teamId,
        assigneeId: ticket.assigneeId,
        contactId: ticket.contactId,
        messageId: botMessage.id,
        senderType: 'bot',
        senderId: null,
        type: 'text',
        content: botMessage.content,
        isInternal: false,
        mentionUserIds: [],
        attachmentIds: [],
        clientMessageId: null,
        deliveryStatus: 'sent',
        createdAt: botMessage.createdAt,
      } satisfies MessageCreatedEvent);

      if (retrieval.auditId) {
        void this.knowledgeProvider
          .recordAnswer({
            credentials: creds,
            auditId: retrieval.auditId,
            answer: guard.sanitizedAnswer,
            metadata: { ticket_id: ticket.id, message_id: botMessage.id, mode: 'auto' },
          })
          .catch(() => undefined);
      }

      const logged = await this.answerRepo.createIdempotent({
        workspaceId,
        ticketId: ticket.id,
        messageId: event.messageId,
        mode: settings.mode,
        outcome: 'sent',
        hubAuditId: retrieval.auditId,
        answerPreview: guard.sanitizedAnswer,
        citations: generated.citations,
        credits: creditsConsumed,
        tokensIn: generated.tokensIn,
        tokensOut: generated.tokensOut,
        latencyMs,
      });

      this.events.emit(DOMAIN_EVENTS.AI_ANSWER_SENT, {
        workspaceId,
        ticketId: ticket.id,
        messageId: botMessage.id,
        outcome: 'sent',
        hubAuditId: retrieval.auditId,
        credits: creditsConsumed,
      } satisfies AiAnswerEventPayload);

      return logged;
    }

    // Suggest mode: store draft as answer log & emit `ai.answer.suggested`
    const suggested = await this.answerRepo.createIdempotent({
      workspaceId,
      ticketId: ticket.id,
      messageId: event.messageId,
      mode: settings.mode,
      outcome: 'suggested',
      hubAuditId: retrieval.auditId,
      answerPreview: guard.sanitizedAnswer,
      citations: generated.citations,
      credits: creditsConsumed,
      tokensIn: generated.tokensIn,
      tokensOut: generated.tokensOut,
      latencyMs,
    });

    this.events.emit(DOMAIN_EVENTS.AI_ANSWER_SUGGESTED, {
      workspaceId,
      ticketId: ticket.id,
      messageId: event.messageId,
      outcome: 'suggested',
      hubAuditId: retrieval.auditId,
      credits: creditsConsumed,
    } satisfies AiAnswerEventPayload);

    return suggested;
  }

  /**
   * On-demand agent reply suggestion endpoint: `POST /api/v1/tickets/:id/ai/suggest` (T7.5.2).
   */
  async suggestReplyForTicket(
    actor: AuthenticatedUser,
    ticketId: string,
  ): Promise<SuggestTicketReplyResponse> {
    const workspaceId = TenantContext.requireWorkspaceId();
    const startMs = Date.now();
    const ticket = await this.ticketRepo.findById(ticketId);
    if (!ticket) {
      throw new AppError('ticket_not_found', 'Ticket not found');
    }

    const settings = await this.hubConnection.getOrCreateSettings(workspaceId);
    const creds = await this.hubConnection.getDecryptedCredentials(workspaceId);
    if (!creds) {
      throw new AppError(
        'business_rule_violated',
        'Connect Context Hub in Settings -> AI Knowledge before generating reply suggestions',
      );
    }

    const recentMessages = await this.messageRepo.listByTicket(ticket.id, {
      includeInternal: false,
      limit: 8,
    });
    const history = recentMessages.items
      .filter(
        (m) => m.senderType === 'contact' || m.senderType === 'agent' || m.senderType === 'bot',
      )
      .map((m) => ({
        role: m.senderType as 'contact' | 'agent' | 'bot',
        content: m.content,
      }));
    const latestContactMsg =
      [...recentMessages.items].reverse().find((m) => m.senderType === 'contact')?.content ??
      ticket.subject;

    const { redacted } = buildHubTaskQuery({
      subject: ticket.subject,
      latestMessage: latestContactMsg,
      recentHistory: history,
    });

    const retrieval = await this.knowledgeProvider.query({
      credentials: creds,
      task: redacted,
      limit: 8,
      tokenBudget: 4000,
    });

    if (retrieval.hits.length < settings.guardrails.min_hits) {
      return {
        ticket_id: ticket.id,
        draft: null,
        outcome: 'handoff',
        handoff_reason: 'insufficient_knowledge_hits',
        citations: [],
        hub_audit_id: retrieval.auditId,
        credits_consumed: 0,
        latency_ms: Date.now() - startMs,
      };
    }

    const idempotencyKey = `ai_suggest:${ticket.id}:${actor.id}:${Date.now()}`;
    let creditsConsumed = 0;
    if (this.entitlements) {
      await this.entitlements.consume('ai_credits', 1, {
        workspaceId,
        idempotencyKey,
        refType: 'ticket_ai_suggest',
        refId: ticket.id,
      });
      creditsConsumed = 1;
    }

    const language =
      (ticket.sourceMeta.language === 'en' ? 'en' : settings.guardrails.languages[0]) ?? 'vi';
    const generated = await this.answerGenerator.generate({
      question: redacted,
      history,
      hits: retrieval.hits,
      instructions: retrieval.instructions,
      language,
      guardrails: settings.guardrails,
      mode: 'suggest',
    });

    const guard = applyOutputGuardrails({
      answer: generated.answer,
      citations: generated.citations,
      guardrails: settings.guardrails,
      requireCitations: true,
    });

    const latencyMs = Date.now() - startMs;
    const outcome = guard.ok ? 'suggested' : 'blocked';

    await this.answerRepo.createIdempotent({
      workspaceId,
      ticketId: ticket.id,
      messageId: idempotencyKey,
      mode: settings.mode,
      outcome,
      handoffReason: guard.blockedReason,
      hubAuditId: retrieval.auditId,
      answerPreview: guard.ok ? guard.sanitizedAnswer : null,
      citations: generated.citations,
      credits: creditsConsumed,
      tokensIn: generated.tokensIn,
      tokensOut: generated.tokensOut,
      latencyMs,
    });

    return {
      ticket_id: ticket.id,
      draft: guard.ok ? guard.sanitizedAnswer : null,
      outcome,
      handoff_reason: guard.blockedReason,
      citations: generated.citations.map((c) => ({
        document_id: c.documentId,
        title: c.title,
        ...(c.excerpt ? { excerpt: c.excerpt } : {}),
        ...(typeof c.score === 'number' ? { score: c.score } : {}),
      })),
      hub_audit_id: retrieval.auditId,
      credits_consumed: creditsConsumed,
      latency_ms: latencyMs,
    };
  }

  async listAnswerLogs(query: ListAiAnswersQuery): Promise<{
    items: AiAnswerLogDto[];
    analytics: {
      total: number;
      sent: number;
      suggested: number;
      handoff: number;
      blocked: number;
      total_credits: number;
      avg_latency_ms: number;
    };
  }> {
    const workspaceId = TenantContext.requireWorkspaceId();
    const [items, analytics] = await Promise.all([
      this.answerRepo.listByWorkspace(workspaceId, {
        outcome: query.outcome,
        ticketId: query.ticket_id,
        limit: query.limit,
      }),
      this.answerRepo.summarizeAnalytics(workspaceId),
    ]);
    return {
      items: items.map(presentAiAnswer),
      analytics: {
        total: analytics.total,
        sent: analytics.sent,
        suggested: analytics.suggested,
        handoff: analytics.handoff,
        blocked: analytics.blocked,
        total_credits: analytics.totalCredits,
        avg_latency_ms: analytics.avgLatencyMs,
      },
    };
  }

  private async executeHandoff(params: {
    workspaceId: string;
    ticketId: string;
    contactId: string;
    teamId: string | null;
    assigneeId: string | null;
    messageId: string;
    mode: AiAnswerEntity['mode'];
    reason: string;
    questionSummary: string;
    citations: Citation[];
    hubAuditId: string | null;
    credits: number;
    latencyMs: number;
    language: 'vi' | 'en';
  }): Promise<AiAnswerEntity> {
    const sourcesNote =
      params.citations.length > 0
        ? `\nRetrieved sources: ${params.citations.map((c) => c.title).join(', ')}`
        : '';

    // 1. Post internal note summarizing the question & retrieved sources for the human agent (docs/21 §4)
    await this.messageRepo.createIdempotent({
      ticketId: params.ticketId,
      senderType: 'system',
      senderId: null,
      type: 'note',
      content: `[AI Handoff — ${params.reason}]\nCustomer question: ${params.questionSummary}${sourcesNote}`,
      isInternal: true,
      mentionUserIds: [],
      attachmentIds: [],
      clientMessageId: `ai_handoff_note:${params.messageId}`,
      metadata: {
        ai_handoff: true,
        handoff_reason: params.reason,
        hub_audit_id: params.hubAuditId,
      },
    });

    // 2. Post polite canned handoff message to customer
    const customerNotice =
      params.language === 'vi'
        ? 'Cảm ơn bạn đã liên hệ. Tôi đang chuyển cuộc trò chuyện tới nhân viên hỗ trợ để giúp bạn ngay.'
        : 'Thank you for reaching out. An agent will be with you shortly to assist.';

    const { message: botNotice } = await this.messageRepo.createIdempotent({
      ticketId: params.ticketId,
      senderType: 'bot',
      senderId: null,
      type: 'text',
      content: customerNotice,
      isInternal: false,
      mentionUserIds: [],
      attachmentIds: [],
      clientMessageId: `ai_handoff_msg:${params.messageId}`,
      metadata: { ai_generated: true, ai_label: 'AI assistant', ai_handoff: true },
    });

    this.events.emit(DOMAIN_EVENTS.MESSAGE_CREATED, {
      ticketId: params.ticketId,
      teamId: params.teamId,
      assigneeId: params.assigneeId,
      contactId: params.contactId,
      messageId: botNotice.id,
      senderType: 'bot',
      senderId: null,
      type: 'text',
      content: botNotice.content,
      isInternal: false,
      mentionUserIds: [],
      attachmentIds: [],
      clientMessageId: null,
      deliveryStatus: 'sent',
      createdAt: botNotice.createdAt,
    } satisfies MessageCreatedEvent);

    const logged = await this.answerRepo.createIdempotent({
      workspaceId: params.workspaceId,
      ticketId: params.ticketId,
      messageId: params.messageId,
      mode: params.mode,
      outcome: 'handoff',
      handoffReason: params.reason,
      hubAuditId: params.hubAuditId,
      answerPreview: customerNotice,
      citations: params.citations,
      credits: params.credits,
      tokensIn: 0,
      tokensOut: 0,
      latencyMs: params.latencyMs,
    });

    this.events.emit(DOMAIN_EVENTS.AI_HANDOFF_REQUESTED, {
      workspaceId: params.workspaceId,
      ticketId: params.ticketId,
      messageId: params.messageId,
      outcome: 'handoff',
      hubAuditId: params.hubAuditId,
      credits: params.credits,
      reason: params.reason,
    } satisfies AiAnswerEventPayload);

    return logged;
  }
}
