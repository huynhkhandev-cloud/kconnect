import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import type { AiAnswerOutcome } from '@kconnect/shared';
import type { AiAnswerEntity } from '../../domain/ai-knowledge.entity';
import type {
  AiAnswerAnalytics,
  AiAnswerRepository,
  CreateAiAnswerInput,
} from '../../domain/ai-knowledge.repository';
import { AiAnswerSchemaModel, type AiAnswerDocument } from '../schemas/ai-answer.schema';

function isDuplicateKeyError(err: unknown): boolean {
  return (
    typeof err === 'object' &&
    err !== null &&
    'code' in err &&
    (err as { code?: number }).code === 11000
  );
}

function toEntity(doc: AiAnswerDocument): AiAnswerEntity {
  return {
    id: doc._id.toString(),
    workspaceId: doc.workspace_id.toString(),
    ticketId: doc.ticket_id ? doc.ticket_id.toString() : null,
    messageId: doc.message_id,
    mode: doc.mode,
    outcome: doc.outcome,
    handoffReason: doc.handoff_reason ?? null,
    hubAuditId: doc.hub_audit_id ?? null,
    answerPreview: doc.answer_preview ?? null,
    citations: (doc.citations ?? []).map((c) => ({
      documentId: c.document_id,
      title: c.title,
      ...(c.excerpt ? { excerpt: c.excerpt } : {}),
      ...(typeof c.score === 'number' ? { score: c.score } : {}),
    })),
    credits: doc.credits,
    tokensIn: doc.tokens_in,
    tokensOut: doc.tokens_out,
    latencyMs: doc.latency_ms,
    createdAt: doc.created_at,
  };
}

@Injectable()
export class AiAnswerMongoRepository implements AiAnswerRepository {
  constructor(
    @InjectModel(AiAnswerSchemaModel.name)
    private readonly model: Model<AiAnswerDocument>,
  ) {}

  async createIdempotent(input: CreateAiAnswerInput): Promise<AiAnswerEntity> {
    const wsOid = new Types.ObjectId(input.workspaceId);
    try {
      const doc = await this.model.create({
        workspace_id: wsOid,
        ticket_id:
          input.ticketId && Types.ObjectId.isValid(input.ticketId)
            ? new Types.ObjectId(input.ticketId)
            : null,
        message_id: input.messageId,
        mode: input.mode,
        outcome: input.outcome,
        handoff_reason: input.handoffReason ?? null,
        hub_audit_id: input.hubAuditId ?? null,
        answer_preview: input.answerPreview ? input.answerPreview.slice(0, 400) : null,
        citations: input.citations.map((c) => ({
          document_id: c.documentId,
          title: c.title,
          excerpt: c.excerpt ?? null,
          score: c.score ?? null,
        })),
        credits: input.credits,
        tokens_in: input.tokensIn,
        tokens_out: input.tokensOut,
        latency_ms: input.latencyMs,
      });
      return toEntity(doc);
    } catch (err) {
      if (isDuplicateKeyError(err)) {
        const existing = await this.model
          .findOne({ workspace_id: wsOid, message_id: input.messageId })
          .exec();
        if (existing) {
          return toEntity(existing);
        }
      }
      throw err;
    }
  }

  async findByMessageId(workspaceId: string, messageId: string): Promise<AiAnswerEntity | null> {
    if (!Types.ObjectId.isValid(workspaceId)) return null;
    const doc = await this.model
      .findOne({ workspace_id: new Types.ObjectId(workspaceId), message_id: messageId })
      .exec();
    return doc ? toEntity(doc) : null;
  }

  async countBotRepliesForTicket(workspaceId: string, ticketId: string): Promise<number> {
    if (!Types.ObjectId.isValid(workspaceId) || !Types.ObjectId.isValid(ticketId)) return 0;
    return this.model
      .countDocuments({
        workspace_id: new Types.ObjectId(workspaceId),
        ticket_id: new Types.ObjectId(ticketId),
        outcome: 'sent',
      })
      .exec();
  }

  async listByWorkspace(
    workspaceId: string,
    filter?: { outcome?: AiAnswerOutcome; ticketId?: string; limit?: number },
  ): Promise<AiAnswerEntity[]> {
    if (!Types.ObjectId.isValid(workspaceId)) return [];
    const query: Record<string, unknown> = { workspace_id: new Types.ObjectId(workspaceId) };
    if (filter?.outcome) query.outcome = filter.outcome;
    if (filter?.ticketId && Types.ObjectId.isValid(filter.ticketId)) {
      query.ticket_id = new Types.ObjectId(filter.ticketId);
    }
    const docs = await this.model
      .find(query)
      .sort({ created_at: -1 })
      .limit(filter?.limit ?? 50)
      .exec();
    return docs.map(toEntity);
  }

  async summarizeAnalytics(workspaceId: string): Promise<AiAnswerAnalytics> {
    if (!Types.ObjectId.isValid(workspaceId)) {
      return {
        total: 0,
        sent: 0,
        suggested: 0,
        handoff: 0,
        blocked: 0,
        totalCredits: 0,
        avgLatencyMs: 0,
      };
    }
    const rows = await this.model
      .aggregate<{
        _id: AiAnswerOutcome;
        count: number;
        credits: number;
        latencySum: number;
      }>([
        { $match: { workspace_id: new Types.ObjectId(workspaceId) } },
        {
          $group: {
            _id: '$outcome',
            count: { $sum: 1 },
            credits: { $sum: '$credits' },
            latencySum: { $sum: '$latency_ms' },
          },
        },
      ])
      .exec();

    const analytics: AiAnswerAnalytics = {
      total: 0,
      sent: 0,
      suggested: 0,
      handoff: 0,
      blocked: 0,
      totalCredits: 0,
      avgLatencyMs: 0,
    };
    let totalLatency = 0;
    for (const row of rows) {
      analytics.total += row.count;
      analytics.totalCredits += row.credits;
      totalLatency += row.latencySum;
      if (row._id === 'sent') analytics.sent = row.count;
      if (row._id === 'suggested') analytics.suggested = row.count;
      if (row._id === 'handoff') analytics.handoff = row.count;
      if (row._id === 'blocked') analytics.blocked = row.count;
    }
    analytics.avgLatencyMs = analytics.total > 0 ? Math.round(totalLatency / analytics.total) : 0;
    return analytics;
  }
}
