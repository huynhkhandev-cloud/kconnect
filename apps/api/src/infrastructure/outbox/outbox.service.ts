import { randomUUID } from 'node:crypto';
import { Injectable, Logger } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { InjectModel } from '@nestjs/mongoose';
import { Model, trusted } from 'mongoose';
import {
  DomainEventOutboxDocument,
  type HydratedDomainEventOutboxDocument,
  type OutboxStatus,
} from './schemas/domain-event-outbox.schema';

export interface OutboxRecord {
  id: string;
  eventId: string;
  eventName: string;
  payload: Record<string, unknown>;
  status: OutboxStatus;
  attempts: number;
  maxAttempts: number;
  nextAttemptAt: Date;
  publishedAt: Date | null;
  lastError: string | null;
}

export interface EnqueueOutboxEventInput {
  eventId?: string;
  eventName: string;
  payload: Record<string, unknown>;
  maxAttempts?: number;
}

function toRecord(doc: DomainEventOutboxDocument): OutboxRecord {
  return {
    id: doc._id.toHexString(),
    eventId: doc.event_id,
    eventName: doc.event_name,
    payload: doc.payload ?? {},
    status: doc.status,
    attempts: doc.attempts ?? 0,
    maxAttempts: doc.max_attempts ?? 5,
    nextAttemptAt: doc.next_attempt_at,
    publishedAt: doc.published_at ?? null,
    lastError: doc.last_error ?? null,
  };
}

@Injectable()
export class OutboxService {
  private readonly logger = new Logger(OutboxService.name);

  constructor(
    @InjectModel(DomainEventOutboxDocument.name)
    private readonly outboxModel: Model<HydratedDomainEventOutboxDocument>,
    private readonly events: EventEmitter2,
  ) {}

  /**
   * Idempotently enqueues a domain event into MongoDB `domain_event_outbox`.
   * Re-submitting the same `eventId` is a no-op so retries/restarts remain exactly-once in effect.
   */
  async enqueue(
    input: EnqueueOutboxEventInput,
  ): Promise<{ record: OutboxRecord; created: boolean }> {
    const eventId = input.eventId?.trim() || `evt_${randomUUID()}`;
    const existing = await this.outboxModel.findOne({ event_id: eventId }).lean().exec();
    if (existing) {
      return { record: toRecord(existing), created: false };
    }

    try {
      const created = await this.outboxModel.create({
        event_id: eventId,
        event_name: input.eventName,
        payload: input.payload,
        status: 'pending',
        attempts: 0,
        max_attempts: input.maxAttempts ?? 5,
        next_attempt_at: new Date(),
      });
      return { record: toRecord(created.toObject()), created: true };
    } catch (err: unknown) {
      const code = (err as { code?: number }).code;
      if (code === 11000) {
        const dupe = await this.outboxModel.findOne({ event_id: eventId }).lean().exec();
        if (dupe) {
          return { record: toRecord(dupe), created: false };
        }
      }
      throw err;
    }
  }

  /**
   * Relays due pending outbox events to registered listeners.
   * Marks published on success or schedules exponential backoff on failure.
   */
  async relayPendingBatch(
    now: Date = new Date(),
    limit = 50,
    publisher?: (record: OutboxRecord) => Promise<void>,
  ): Promise<{ published: number; failed: number }> {
    const docs = await this.outboxModel
      .find({
        status: 'pending',
        next_attempt_at: trusted({ $lte: now }),
      })
      .sort({ next_attempt_at: 1, _id: 1 })
      .limit(limit)
      .lean()
      .exec();

    let published = 0;
    let failed = 0;

    for (const doc of docs) {
      const record = toRecord(doc);
      const nextAttempts = record.attempts + 1;
      try {
        if (publisher) {
          await publisher(record);
        } else {
          await this.events.emitAsync(record.eventName, {
            ...record.payload,
            eventId: record.eventId,
          });
        }

        await this.outboxModel
          .updateOne(
            { _id: doc._id, status: 'pending' },
            {
              $set: {
                status: 'published',
                attempts: nextAttempts,
                published_at: now,
                last_error: null,
              },
            },
          )
          .exec();
        published++;
      } catch (err) {
        const errMsg = err instanceof Error ? err.message : 'Outbox relay failed';
        const exhausted = nextAttempts >= record.maxAttempts;
        const backoffMs = Math.min(300_000, 5_000 * Math.pow(2, nextAttempts - 1));

        await this.outboxModel
          .updateOne(
            { _id: doc._id },
            {
              $set: {
                status: exhausted ? 'failed' : 'pending',
                attempts: nextAttempts,
                next_attempt_at: new Date(now.getTime() + backoffMs),
                last_error: errMsg,
              },
            },
          )
          .exec();
        this.logger.warn(
          { eventId: record.eventId, eventName: record.eventName, attempts: nextAttempts, errMsg },
          'Outbox relay attempt failed',
        );
        failed++;
      }
    }

    return { published, failed };
  }

  async findByEventId(eventId: string): Promise<OutboxRecord | null> {
    const doc = await this.outboxModel.findOne({ event_id: eventId }).lean().exec();
    return doc ? toRecord(doc) : null;
  }
}
