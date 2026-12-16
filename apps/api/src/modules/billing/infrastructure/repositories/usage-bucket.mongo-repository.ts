import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types, trusted } from 'mongoose';
import type { UsageBucketEntity } from '../../domain/billing.entity';
import type {
  AtomicConsumeInput,
  AtomicConsumeOutcome,
  BucketDriftRecord,
  CreateGrantBucketInput,
  EnsurePlanBucketInput,
  UsageBucketRepository,
} from '../../domain/billing.repository';
import { UsageBucketSchemaModel, type UsageBucketDocument } from '../schemas/usage-bucket.schema';
import { UsageEventSchemaModel, type UsageEventDocument } from '../schemas/usage-event.schema';

function toBucketEntity(doc: UsageBucketDocument): UsageBucketEntity {
  return {
    id: doc._id.toString(),
    workspaceId: doc.workspace_id.toString(),
    bucketKey: doc.bucket_key,
    source: doc.source,
    sourceRef: doc.source_ref ? doc.source_ref.toString() : null,
    granted: doc.granted,
    used: doc.used,
    periodStart: doc.period_start ?? null,
    periodEnd: doc.period_end ?? null,
    expiresAt: doc.expires_at ?? null,
    createdAt: doc.created_at,
    updatedAt: doc.updated_at,
    version: doc.version,
  };
}

function isDuplicateKeyError(err: unknown): boolean {
  return (
    typeof err === 'object' &&
    err !== null &&
    'code' in err &&
    (err as { code?: number }).code === 11000
  );
}

/**
 * Sorts candidate buckets per docs/18 §5.2:
 * 1. Plan bucket first (`source === 'plan'`)
 * 2. Add-ons / grants next ordered by earliest `expires_at` (null = never expires goes last)
 */
function sortCandidateBuckets(buckets: UsageBucketDocument[]): UsageBucketDocument[] {
  return [...buckets].sort((a, b) => {
    const aPlan = a.source === 'plan' ? 0 : 1;
    const bPlan = b.source === 'plan' ? 0 : 1;
    if (aPlan !== bPlan) {
      return aPlan - bPlan;
    }
    const aExp = a.expires_at ? a.expires_at.getTime() : Number.MAX_SAFE_INTEGER;
    const bExp = b.expires_at ? b.expires_at.getTime() : Number.MAX_SAFE_INTEGER;
    if (aExp !== bExp) {
      return aExp - bExp;
    }
    return a.created_at.getTime() - b.created_at.getTime();
  });
}

@Injectable()
export class UsageBucketMongoRepository implements UsageBucketRepository {
  constructor(
    @InjectModel(UsageBucketSchemaModel.name)
    private readonly bucketModel: Model<UsageBucketDocument>,
    @InjectModel(UsageEventSchemaModel.name)
    private readonly eventModel: Model<UsageEventDocument>,
  ) {}

  async ensurePlanBucket(input: EnsurePlanBucketInput): Promise<UsageBucketEntity> {
    const wsOid = new Types.ObjectId(input.workspaceId);
    const doc = await this.bucketModel
      .findOneAndUpdate(
        {
          workspace_id: wsOid,
          bucket_key: input.bucketKey,
          source: 'plan',
          period_start: input.periodStart,
        },
        trusted({
          $setOnInsert: {
            workspace_id: wsOid,
            bucket_key: input.bucketKey,
            source: 'plan',
            source_ref: null,
            granted: Math.max(0, Math.trunc(input.granted)),
            used: 0,
            period_start: input.periodStart,
            period_end: input.periodEnd,
            expires_at: input.periodEnd,
          },
        }),
        { upsert: true, returnDocument: 'after' },
      )
      .exec();
    return toBucketEntity(doc);
  }

  async createGrantBucket(input: CreateGrantBucketInput): Promise<UsageBucketEntity> {
    const doc = await this.bucketModel.create({
      workspace_id: new Types.ObjectId(input.workspaceId),
      bucket_key: input.bucketKey,
      source: input.source,
      source_ref: input.sourceRef ? new Types.ObjectId(input.sourceRef) : null,
      granted: Math.max(0, Math.trunc(input.granted)),
      used: 0,
      period_start: null,
      period_end: null,
      expires_at: input.expiresAt ?? null,
    });
    return toBucketEntity(doc);
  }

  async listActiveBuckets(
    workspaceId: string,
    now: Date,
    bucketKey?: string,
  ): Promise<UsageBucketEntity[]> {
    if (!Types.ObjectId.isValid(workspaceId)) return [];
    const docs = await this.findActiveBucketDocs(new Types.ObjectId(workspaceId), now, bucketKey);
    return sortCandidateBuckets(docs).map(toBucketEntity);
  }

  async consumeAtomically(input: AtomicConsumeInput): Promise<AtomicConsumeOutcome> {
    const wsOid = new Types.ObjectId(input.workspaceId);
    const amount = Math.trunc(input.amount);
    if (amount <= 0) {
      const totals = await this.computeBucketTotals(wsOid, input.bucketKey, input.now);
      return {
        ok: true,
        alreadyConsumed: false,
        softOverage: false,
        eventIds: [],
        ...totals,
      };
    }

    // 1. Check idempotency key first (fast path)
    const existingEvent = await this.eventModel
      .findOne({ workspace_id: wsOid, idempotency_key: input.idempotencyKey })
      .exec();
    if (existingEvent) {
      const totals = await this.computeBucketTotals(wsOid, input.bucketKey, input.now);
      return {
        ok: true,
        alreadyConsumed: true,
        softOverage: false,
        eventIds: [existingEvent._id.toString()],
        ...totals,
      };
    }

    // 2. Atomic conditional consumption across candidate buckets (plan first, then earliest expiry)
    const acquisitions: Array<{ bucketId: Types.ObjectId; taken: number }> = [];
    let remainingToTake = amount;
    let softOverage = false;

    const maxRetries = 6;
    for (let attempt = 0; attempt < maxRetries && remainingToTake > 0; attempt += 1) {
      const activeDocs = sortCandidateBuckets(
        await this.findActiveBucketDocs(wsOid, input.now, input.bucketKey),
      );

      let madeProgress = false;
      for (const candidate of activeDocs) {
        if (remainingToTake <= 0) break;
        const available = Math.max(0, candidate.granted - candidate.used);
        if (available <= 0) continue;

        const step = Math.min(remainingToTake, available);
        // Atomic conditional update guarded by $expr: used + step <= granted
        const updated = await this.bucketModel
          .findOneAndUpdate(
            {
              _id: candidate._id,
              workspace_id: wsOid,
              $expr: trusted({ $lte: [trusted({ $add: ['$used', step] }), '$granted'] }),
            },
            trusted({ $inc: { used: step } }),
            { returnDocument: 'after', sanitizeFilter: false },
          )
          .exec();

        if (updated) {
          acquisitions.push({ bucketId: candidate._id, taken: step });
          remainingToTake -= step;
          madeProgress = true;
        }
      }

      if (!madeProgress) {
        // Re-check if any bucket still has room (contended retry)
        const fresh = await this.findActiveBucketDocs(wsOid, input.now, input.bucketKey);
        const totalAvail = fresh.reduce((sum, b) => sum + Math.max(0, b.granted - b.used), 0);
        if (totalAvail <= 0) {
          break;
        }
      }
    }

    // 3. Soft meter fallback (allow_and_flag): allow overage on the primary bucket
    if (remainingToTake > 0 && input.allowSoftOverage) {
      const activeDocs = sortCandidateBuckets(
        await this.findActiveBucketDocs(wsOid, input.now, input.bucketKey),
      );
      const target = activeDocs[0];
      if (target) {
        await this.bucketModel
          .findByIdAndUpdate(target._id, trusted({ $inc: { used: remainingToTake } }))
          .exec();
        acquisitions.push({ bucketId: target._id, taken: remainingToTake });
        remainingToTake = 0;
        softOverage = true;
      }
    }

    // 4. Hard exhaustion: roll back any partial acquisitions cleanly
    if (remainingToTake > 0) {
      await this.rollbackAcquisitions(acquisitions);
      const totals = await this.computeBucketTotals(wsOid, input.bucketKey, input.now);
      return {
        ok: false,
        alreadyConsumed: false,
        softOverage: false,
        eventIds: [],
        ...totals,
      };
    }

    // 5. Persist append-only usage_events with idempotency key (handles concurrent duplicate retries!)
    const eventIds: string[] = [];
    try {
      for (let i = 0; i < acquisitions.length; i += 1) {
        const acq = acquisitions[i];
        if (!acq) continue;
        const key = i === 0 ? input.idempotencyKey : `${input.idempotencyKey}#part-${i}`;
        const ev = await this.eventModel.create({
          workspace_id: wsOid,
          bucket_key: input.bucketKey,
          bucket_id: acq.bucketId,
          amount: acq.taken,
          idempotency_key: key,
          ref_type: input.refType,
          ref_id: input.refId,
        });
        eventIds.push(ev._id.toString());
      }
    } catch (err) {
      if (isDuplicateKeyError(err)) {
        // Another concurrent request with the same idempotencyKey won; roll back our increment
        await this.rollbackAcquisitions(acquisitions);
        const existing = await this.eventModel
          .findOne({ workspace_id: wsOid, idempotency_key: input.idempotencyKey })
          .exec();
        const totals = await this.computeBucketTotals(wsOid, input.bucketKey, input.now);
        return {
          ok: true,
          alreadyConsumed: true,
          softOverage: false,
          eventIds: existing ? [existing._id.toString()] : [],
          ...totals,
        };
      }
      await this.rollbackAcquisitions(acquisitions);
      throw err;
    }

    const totals = await this.computeBucketTotals(wsOid, input.bucketKey, input.now);
    return {
      ok: true,
      alreadyConsumed: false,
      softOverage,
      eventIds,
      ...totals,
    };
  }

  async refundAtomically(params: {
    workspaceId: string;
    bucketKey: string;
    amount: number;
    idempotencyKey: string;
  }): Promise<boolean> {
    const wsOid = new Types.ObjectId(params.workspaceId);
    const refundKey = `refund:${params.idempotencyKey}`;

    const alreadyRefunded = await this.eventModel
      .findOne({ workspace_id: wsOid, idempotency_key: refundKey })
      .exec();
    if (alreadyRefunded) {
      return false;
    }

    const original = await this.eventModel
      .findOne({ workspace_id: wsOid, idempotency_key: params.idempotencyKey })
      .exec();
    if (!original) {
      return false;
    }

    const refundAmount = Math.min(Math.trunc(params.amount), Math.max(0, original.amount));
    if (refundAmount <= 0) {
      return false;
    }

    try {
      await this.eventModel.create({
        workspace_id: wsOid,
        bucket_key: params.bucketKey,
        bucket_id: original.bucket_id,
        amount: -refundAmount,
        idempotency_key: refundKey,
        ref_type: 'refund',
        ref_id: original.ref_id,
      });
    } catch (err) {
      if (isDuplicateKeyError(err)) {
        return false;
      }
      throw err;
    }

    await this.bucketModel
      .findOneAndUpdate(
        { _id: original.bucket_id, used: trusted({ $gte: refundAmount }) },
        trusted({ $inc: { used: -refundAmount } }),
      )
      .exec();

    return true;
  }

  async reconcileDrift(now: Date): Promise<BucketDriftRecord[]> {
    const buckets = await this.bucketModel
      .find({
        $or: trusted([{ expires_at: null }, { expires_at: trusted({ $gt: now }) }]),
      })
      .exec();

    if (buckets.length === 0) {
      return [];
    }

    const bucketIds = buckets.map((b) => b._id);
    const eventSums = await this.eventModel
      .aggregate<{ _id: Types.ObjectId; total: number }>([
        { $match: { bucket_id: { $in: bucketIds } } },
        { $group: { _id: '$bucket_id', total: { $sum: '$amount' } } },
      ])
      .exec();

    const sumByBucket = new Map(eventSums.map((e) => [e._id.toString(), e.total]));
    const drifts: BucketDriftRecord[] = [];
    for (const bucket of buckets) {
      const id = bucket._id.toString();
      const eventsSum = sumByBucket.get(id) ?? 0;
      const drift = bucket.used - eventsSum;
      if (drift !== 0) {
        drifts.push({
          workspaceId: bucket.workspace_id.toString(),
          bucketId: id,
          bucketKey: bucket.bucket_key,
          bucketUsed: bucket.used,
          eventsSum,
          drift,
        });
      }
    }

    return drifts;
  }

  private async rollbackAcquisitions(
    acquisitions: Array<{ bucketId: Types.ObjectId; taken: number }>,
  ): Promise<void> {
    for (const acq of acquisitions) {
      await this.bucketModel
        .findByIdAndUpdate(acq.bucketId, trusted({ $inc: { used: -acq.taken } }))
        .exec();
    }
  }

  private async findActiveBucketDocs(
    wsOid: Types.ObjectId,
    now: Date,
    bucketKey?: string,
  ): Promise<UsageBucketDocument[]> {
    const filter: Record<string, unknown> = {
      workspace_id: wsOid,
      $and: trusted([
        { $or: trusted([{ expires_at: null }, { expires_at: trusted({ $gt: now }) }]) },
        { $or: trusted([{ period_start: null }, { period_start: trusted({ $lte: now }) }]) },
        { $or: trusted([{ period_end: null }, { period_end: trusted({ $gt: now }) }]) },
      ]),
    };
    if (bucketKey) {
      filter.bucket_key = bucketKey;
    }
    // An immediate upgrade can overlap the previous period. Pick its replacement
    // before looking at remaining units so an exhausted plan never revives the old one.
    const docs = await this.bucketModel.find(filter).sort({ period_start: -1 }).exec();
    const selectedPlans = new Set<string>();
    return docs.filter((doc) => {
      if (doc.source !== 'plan') return true;
      if (selectedPlans.has(doc.bucket_key)) return false;
      selectedPlans.add(doc.bucket_key);
      return true;
    });
  }

  private async computeBucketTotals(
    wsOid: Types.ObjectId,
    bucketKey: string,
    now: Date,
  ): Promise<{ totalUsed: number; totalGranted: number; resetsAt: Date | null }> {
    const docs = await this.findActiveBucketDocs(wsOid, now, bucketKey);
    let totalUsed = 0;
    let totalGranted = 0;
    let resetsAt: Date | null = null;
    for (const doc of docs) {
      totalUsed += doc.used;
      totalGranted += doc.granted;
      if (doc.source === 'plan' && doc.period_end) {
        resetsAt = doc.period_end;
      }
    }
    return { totalUsed, totalGranted, resetsAt };
  }
}
