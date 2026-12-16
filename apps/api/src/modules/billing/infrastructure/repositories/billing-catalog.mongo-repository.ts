import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types, trusted } from 'mongoose';
import type {
  BillingInterval,
  PlanStatus,
  PlanVisibility,
  SubscriptionStatus,
} from '@kconnect/shared';
import {
  INITIAL_ADD_ON_PACKS_SEED,
  INITIAL_FEATURE_CATALOG,
  INITIAL_PLANS_SEED,
} from '../../domain/billing-catalog.constants';
import type {
  AddOnPackEntity,
  FeatureEntity,
  PlanEntity,
  PlanPriceEntity,
  SubscriptionEntity,
  SubscriptionEventEntity,
} from '../../domain/billing.entity';
import type {
  BillingCatalogRepository,
  CreatePlanInput,
  CreatePlanPriceInput,
  CreateSubscriptionInput,
  RecordSubscriptionEventInput,
  UpdatePlanInput,
  UpdateSubscriptionInput,
  UpsertAddOnPackInput,
  UpsertFeatureInput,
} from '../../domain/billing.repository';
import { AddOnPackSchemaModel, type AddOnPackDocument } from '../schemas/add-on-pack.schema';
import { FeatureSchemaModel, type FeatureDocument } from '../schemas/feature.schema';
import { PlanPriceSchemaModel, type PlanPriceDocument } from '../schemas/plan-price.schema';
import { PlanSchemaModel, type PlanDocument } from '../schemas/plan.schema';
import {
  SubscriptionEventSchemaModel,
  type SubscriptionEventDocument,
} from '../schemas/subscription-event.schema';
import { SubscriptionSchemaModel, type SubscriptionDocument } from '../schemas/subscription.schema';

function toFeatureEntity(doc: FeatureDocument): FeatureEntity {
  return {
    id: doc._id.toString(),
    key: doc.key,
    type: doc.type,
    unit: doc.unit ?? null,
    description: doc.description,
    defaultValue: doc.default_value,
    allowedValues: doc.allowed_values ?? null,
    bucketKey: doc.bucket_key ?? null,
    overagePolicy: doc.overage_policy,
    isPublic: doc.is_public,
    sort: doc.sort,
    createdAt: doc.created_at,
    updatedAt: doc.updated_at,
    version: doc.version,
  };
}

function toPlanEntity(doc: PlanDocument): PlanEntity {
  return {
    id: doc._id.toString(),
    code: doc.code,
    name: doc.name,
    description: doc.description,
    status: doc.status,
    visibility: doc.visibility,
    trialDays: doc.trial_days,
    isDefaultPlan: doc.is_default_plan,
    sort: doc.sort,
    entitlements: doc.entitlements ?? {},
    planVersion: doc.plan_version,
    versionHistory: (doc.version_history ?? []).map((entry) => ({
      version: entry.plan_version,
      entitlements: entry.entitlements ?? {},
      savedAt: entry.saved_at,
    })),
    createdAt: doc.created_at,
    updatedAt: doc.updated_at,
    version: doc.version,
  };
}

function toPlanPriceEntity(doc: PlanPriceDocument): PlanPriceEntity {
  return {
    id: doc._id.toString(),
    planId: doc.plan_id.toString(),
    interval: doc.interval,
    currency: doc.currency,
    amount: doc.amount,
    isActive: doc.is_active,
    createdAt: doc.created_at,
    updatedAt: doc.updated_at,
    version: doc.version,
  };
}

function toAddOnPackEntity(doc: AddOnPackDocument): AddOnPackEntity {
  return {
    id: doc._id.toString(),
    code: doc.code,
    name: doc.name,
    description: doc.description,
    bucketKey: doc.bucket_key,
    quantity: doc.quantity,
    priceAmount: doc.price_amount,
    currency: doc.currency,
    validityDays: doc.validity_days,
    isActive: doc.is_active,
    createdAt: doc.created_at,
    updatedAt: doc.updated_at,
    version: doc.version,
  };
}

function toSubscriptionEntity(doc: SubscriptionDocument): SubscriptionEntity {
  return {
    id: doc._id.toString(),
    workspaceId: doc.workspace_id.toString(),
    planId: doc.plan_id.toString(),
    planVersion: doc.plan_version,
    priceId: doc.price_id ? doc.price_id.toString() : null,
    interval: doc.interval,
    status: doc.status,
    currentPeriodStart: doc.current_period_start,
    currentPeriodEnd: doc.current_period_end ?? null,
    trialEndsAt: doc.trial_ends_at ?? null,
    trialUsed: Boolean(doc.trial_used),
    cancelAtPeriodEnd: Boolean(doc.cancel_at_period_end),
    cancelledAt: doc.cancelled_at ?? null,
    pendingChange: doc.pending_change
      ? {
          planId: doc.pending_change.plan_id.toString(),
          priceId: doc.pending_change.price_id ? doc.pending_change.price_id.toString() : null,
          interval: doc.pending_change.interval,
          effectiveAt: doc.pending_change.effective_at,
        }
      : null,
    entitlementOverrides: doc.entitlement_overrides ?? {},
    overrideExpiresAt: doc.override_expires_at ?? null,
    lastInvoiceId: doc.last_invoice_id ? doc.last_invoice_id.toString() : null,
    graceEndsAt: doc.grace_ends_at ?? null,
    dunningStep: doc.dunning_step ?? 0,
    dunningPaused: Boolean(doc.dunning_paused),
    createdAt: doc.created_at,
    updatedAt: doc.updated_at,
    version: doc.version,
  };
}

function toSubscriptionEventEntity(doc: SubscriptionEventDocument): SubscriptionEventEntity {
  return {
    id: doc._id.toString(),
    workspaceId: doc.workspace_id.toString(),
    subscriptionId: doc.subscription_id.toString(),
    type: doc.type,
    actorUserId: doc.actor_user_id ? doc.actor_user_id.toString() : null,
    reason: doc.reason ?? null,
    metadata: doc.metadata ?? {},
    createdAt: doc.created_at,
  };
}

@Injectable()
export class BillingCatalogMongoRepository implements BillingCatalogRepository {
  constructor(
    @InjectModel(FeatureSchemaModel.name)
    private readonly featureModel: Model<FeatureDocument>,
    @InjectModel(PlanSchemaModel.name)
    private readonly planModel: Model<PlanDocument>,
    @InjectModel(PlanPriceSchemaModel.name)
    private readonly priceModel: Model<PlanPriceDocument>,
    @InjectModel(AddOnPackSchemaModel.name)
    private readonly addOnModel: Model<AddOnPackDocument>,
    @InjectModel(SubscriptionSchemaModel.name)
    private readonly subscriptionModel: Model<SubscriptionDocument>,
    @InjectModel(SubscriptionEventSchemaModel.name)
    private readonly subscriptionEventModel: Model<SubscriptionEventDocument>,
  ) {}

  async listFeatures(): Promise<FeatureEntity[]> {
    const docs = await this.featureModel.find({}).sort({ sort: 1, key: 1 }).exec();
    return docs.map(toFeatureEntity);
  }

  async findFeatureByKey(key: string): Promise<FeatureEntity | null> {
    const doc = await this.featureModel.findOne({ key }).exec();
    return doc ? toFeatureEntity(doc) : null;
  }

  async upsertFeature(input: UpsertFeatureInput): Promise<FeatureEntity> {
    const doc = await this.featureModel
      .findOneAndUpdate(
        { key: input.key },
        trusted({
          $set: {
            type: input.type,
            unit: input.unit,
            description: input.description,
            default_value: input.defaultValue,
            allowed_values: input.allowedValues,
            bucket_key: input.bucketKey,
            overage_policy: input.overagePolicy,
            is_public: input.isPublic,
            sort: input.sort,
          },
          $setOnInsert: { key: input.key },
        }),
        { upsert: true, returnDocument: 'after' },
      )
      .exec();
    return toFeatureEntity(doc);
  }

  async listPlans(filter?: {
    status?: PlanStatus;
    visibility?: PlanVisibility;
  }): Promise<PlanEntity[]> {
    const query: Record<string, unknown> = {};
    if (filter?.status) query.status = filter.status;
    if (filter?.visibility) query.visibility = filter.visibility;
    const docs = await this.planModel.find(query).sort({ sort: 1, code: 1 }).exec();
    return docs.map(toPlanEntity);
  }

  async findPlanById(id: string): Promise<PlanEntity | null> {
    if (!Types.ObjectId.isValid(id)) return null;
    const doc = await this.planModel.findById(new Types.ObjectId(id)).exec();
    return doc ? toPlanEntity(doc) : null;
  }

  async findPlanByCode(code: string): Promise<PlanEntity | null> {
    const doc = await this.planModel.findOne({ code: code.trim().toLowerCase() }).exec();
    return doc ? toPlanEntity(doc) : null;
  }

  async findDefaultPlan(): Promise<PlanEntity | null> {
    const doc = await this.planModel.findOne({ is_default_plan: true, status: 'active' }).exec();
    return doc ? toPlanEntity(doc) : null;
  }

  async createPlan(input: CreatePlanInput): Promise<PlanEntity> {
    const now = new Date();
    const doc = await this.planModel.create({
      code: input.code.trim().toLowerCase(),
      name: input.name.trim(),
      description: input.description,
      status: input.status,
      visibility: input.visibility,
      trial_days: input.trialDays,
      is_default_plan: input.isDefaultPlan,
      sort: input.sort,
      entitlements: input.entitlements,
      plan_version: 1,
      version_history: [
        {
          plan_version: 1,
          entitlements: input.entitlements,
          saved_at: now,
        },
      ],
    });
    return toPlanEntity(doc);
  }

  async updatePlan(id: string, patch: UpdatePlanInput): Promise<PlanEntity | null> {
    if (!Types.ObjectId.isValid(id)) return null;
    const existing = await this.planModel.findById(new Types.ObjectId(id)).exec();
    if (!existing) return null;

    if (patch.name !== undefined) existing.name = patch.name.trim();
    if (patch.description !== undefined) existing.description = patch.description;
    if (patch.status !== undefined) existing.status = patch.status;
    if (patch.visibility !== undefined) existing.visibility = patch.visibility;
    if (patch.trialDays !== undefined) existing.trial_days = patch.trialDays;
    if (patch.isDefaultPlan !== undefined) existing.is_default_plan = patch.isDefaultPlan;
    if (patch.sort !== undefined) existing.sort = patch.sort;

    if (patch.entitlements !== undefined) {
      if (patch.bumpPlanVersion) {
        const nextVersion = existing.plan_version + 1;
        existing.plan_version = nextVersion;
        existing.version_history.push({
          plan_version: nextVersion,
          entitlements: patch.entitlements,
          saved_at: new Date(),
        });
      } else {
        const currentEntry = existing.version_history.find(
          (v) => v.plan_version === existing.plan_version,
        );
        if (currentEntry) {
          currentEntry.entitlements = patch.entitlements;
          currentEntry.saved_at = new Date();
        }
      }
      existing.entitlements = patch.entitlements;
      existing.markModified('entitlements');
      existing.markModified('version_history');
    }

    await existing.save();
    return toPlanEntity(existing);
  }

  async listPlanPrices(planId?: string, onlyActive?: boolean): Promise<PlanPriceEntity[]> {
    const query: Record<string, unknown> = {};
    if (planId && Types.ObjectId.isValid(planId)) {
      query.plan_id = new Types.ObjectId(planId);
    }
    if (onlyActive) {
      query.is_active = true;
    }
    const docs = await this.priceModel.find(query).sort({ created_at: -1 }).exec();
    return docs.map(toPlanPriceEntity);
  }

  async findPlanPriceById(id: string): Promise<PlanPriceEntity | null> {
    if (!Types.ObjectId.isValid(id)) return null;
    const doc = await this.priceModel.findById(new Types.ObjectId(id)).exec();
    return doc ? toPlanPriceEntity(doc) : null;
  }

  async findActivePrice(
    planId: string,
    interval: BillingInterval,
  ): Promise<PlanPriceEntity | null> {
    if (!Types.ObjectId.isValid(planId)) return null;
    const doc = await this.priceModel
      .findOne({ plan_id: new Types.ObjectId(planId), interval, is_active: true })
      .exec();
    return doc ? toPlanPriceEntity(doc) : null;
  }

  async createPlanPrice(input: CreatePlanPriceInput): Promise<PlanPriceEntity> {
    const planOid = new Types.ObjectId(input.planId);
    // Preserve price history: deactivate previous active prices for (plan, interval), never mutate old rows
    await this.priceModel
      .updateMany(
        { plan_id: planOid, interval: input.interval, is_active: true },
        trusted({ $set: { is_active: false } }),
      )
      .exec();

    const doc = await this.priceModel.create({
      plan_id: planOid,
      interval: input.interval,
      currency: 'VND',
      amount: Math.trunc(input.amount),
      is_active: true,
    });
    return toPlanPriceEntity(doc);
  }

  async listAddOnPacks(onlyActive?: boolean): Promise<AddOnPackEntity[]> {
    const query = onlyActive ? { is_active: true } : {};
    const docs = await this.addOnModel.find(query).sort({ price_amount: 1, code: 1 }).exec();
    return docs.map(toAddOnPackEntity);
  }

  async findAddOnPackById(id: string): Promise<AddOnPackEntity | null> {
    if (!Types.ObjectId.isValid(id)) return null;
    const doc = await this.addOnModel.findById(new Types.ObjectId(id)).exec();
    return doc ? toAddOnPackEntity(doc) : null;
  }

  async findAddOnPackByCode(code: string): Promise<AddOnPackEntity | null> {
    const doc = await this.addOnModel.findOne({ code: code.trim().toLowerCase() }).exec();
    return doc ? toAddOnPackEntity(doc) : null;
  }

  async upsertAddOnPack(input: UpsertAddOnPackInput): Promise<AddOnPackEntity> {
    const code = input.code.trim().toLowerCase();
    const doc = await this.addOnModel
      .findOneAndUpdate(
        { code },
        trusted({
          $set: {
            name: input.name.trim(),
            description: input.description,
            bucket_key: input.bucketKey,
            quantity: Math.trunc(input.quantity),
            price_amount: Math.trunc(input.priceAmount),
            currency: 'VND',
            validity_days: Math.trunc(input.validityDays),
            is_active: input.isActive,
          },
          $setOnInsert: { code },
        }),
        { upsert: true, returnDocument: 'after' },
      )
      .exec();
    return toAddOnPackEntity(doc);
  }

  async findSubscriptionByWorkspaceId(workspaceId: string): Promise<SubscriptionEntity | null> {
    if (!Types.ObjectId.isValid(workspaceId)) return null;
    const doc = await this.subscriptionModel
      .findOne({ workspace_id: new Types.ObjectId(workspaceId) })
      .exec();
    return doc ? toSubscriptionEntity(doc) : null;
  }

  async listSubscriptions(filter?: {
    workspaceIds?: string[];
    status?: SubscriptionStatus;
    planId?: string;
    skip?: number;
    limit?: number;
  }): Promise<SubscriptionEntity[]> {
    const query: Record<string, unknown> = {};
    if (filter?.status) query.status = filter.status;
    if (filter?.planId && Types.ObjectId.isValid(filter.planId)) {
      query.plan_id = new Types.ObjectId(filter.planId);
    }
    if (filter?.workspaceIds)
      query.workspace_id = trusted({
        $in: filter.workspaceIds.map((id) => new Types.ObjectId(id)),
      });
    const q = this.subscriptionModel
      .find(query)
      .sort({ created_at: -1, _id: -1 })
      .skip(filter?.skip ?? 0);
    if (filter?.limit) {
      q.limit(filter.limit);
    }
    const docs = await q.exec();
    return docs.map(toSubscriptionEntity);
  }

  async createSubscription(input: CreateSubscriptionInput): Promise<SubscriptionEntity> {
    const doc = await this.subscriptionModel.create({
      workspace_id: new Types.ObjectId(input.workspaceId),
      plan_id: new Types.ObjectId(input.planId),
      plan_version: input.planVersion,
      price_id: input.priceId ? new Types.ObjectId(input.priceId) : null,
      interval: input.interval,
      status: input.status,
      current_period_start: input.currentPeriodStart,
      current_period_end: input.currentPeriodEnd,
      trial_ends_at: input.trialEndsAt ?? null,
      trial_used: Boolean(input.trialUsed),
      cancel_at_period_end: false,
      cancelled_at: null,
      pending_change: null,
      entitlement_overrides: {},
      override_expires_at: null,
      last_invoice_id: null,
      grace_ends_at: null,
      dunning_step: 0,
      dunning_paused: false,
    });
    return toSubscriptionEntity(doc);
  }

  async updateSubscription(
    subscriptionId: string,
    patch: UpdateSubscriptionInput,
  ): Promise<SubscriptionEntity | null> {
    if (!Types.ObjectId.isValid(subscriptionId)) return null;
    const set: Record<string, unknown> = {};
    if (patch.planId !== undefined) set.plan_id = new Types.ObjectId(patch.planId);
    if (patch.planVersion !== undefined) set.plan_version = patch.planVersion;
    if (patch.priceId !== undefined) {
      set.price_id = patch.priceId ? new Types.ObjectId(patch.priceId) : null;
    }
    if (patch.interval !== undefined) set.interval = patch.interval;
    if (patch.status !== undefined) set.status = patch.status;
    if (patch.currentPeriodStart !== undefined) {
      set.current_period_start = patch.currentPeriodStart;
    }
    if (patch.currentPeriodEnd !== undefined) set.current_period_end = patch.currentPeriodEnd;
    if (patch.trialEndsAt !== undefined) set.trial_ends_at = patch.trialEndsAt;
    if (patch.trialUsed !== undefined) set.trial_used = patch.trialUsed;
    if (patch.cancelAtPeriodEnd !== undefined) set.cancel_at_period_end = patch.cancelAtPeriodEnd;
    if (patch.cancelledAt !== undefined) set.cancelled_at = patch.cancelledAt;
    if (patch.pendingChange !== undefined) {
      set.pending_change = patch.pendingChange
        ? {
            plan_id: new Types.ObjectId(patch.pendingChange.planId),
            price_id: patch.pendingChange.priceId
              ? new Types.ObjectId(patch.pendingChange.priceId)
              : null,
            interval: patch.pendingChange.interval,
            effective_at: patch.pendingChange.effectiveAt,
          }
        : null;
    }
    if (patch.entitlementOverrides !== undefined) {
      set.entitlement_overrides = patch.entitlementOverrides;
    }
    if (patch.overrideExpiresAt !== undefined) set.override_expires_at = patch.overrideExpiresAt;
    if (patch.lastInvoiceId !== undefined) {
      set.last_invoice_id = patch.lastInvoiceId ? new Types.ObjectId(patch.lastInvoiceId) : null;
    }
    if (patch.graceEndsAt !== undefined) set.grace_ends_at = patch.graceEndsAt;
    if (patch.dunningStep !== undefined) set.dunning_step = patch.dunningStep;
    if (patch.dunningPaused !== undefined) set.dunning_paused = patch.dunningPaused;

    const doc = await this.subscriptionModel
      .findByIdAndUpdate(new Types.ObjectId(subscriptionId), trusted({ $set: set }), {
        returnDocument: 'after',
      })
      .exec();
    return doc ? toSubscriptionEntity(doc) : null;
  }

  async migrateSubscriptionsToPlanVersion(planId: string, targetVersion: number): Promise<number> {
    if (!Types.ObjectId.isValid(planId)) return 0;
    const res = await this.subscriptionModel
      .updateMany(
        { plan_id: new Types.ObjectId(planId) },
        trusted({ $set: { plan_version: targetVersion } }),
      )
      .exec();
    return res.modifiedCount;
  }

  async recordSubscriptionEvent(
    input: RecordSubscriptionEventInput,
  ): Promise<SubscriptionEventEntity> {
    const doc = await this.subscriptionEventModel.create({
      workspace_id: new Types.ObjectId(input.workspaceId),
      subscription_id: new Types.ObjectId(input.subscriptionId),
      type: input.type,
      actor_user_id: input.actorUserId ? new Types.ObjectId(input.actorUserId) : null,
      reason: input.reason ?? null,
      metadata: input.metadata ?? {},
    });
    return toSubscriptionEventEntity(doc);
  }

  async listSubscriptionEvents(
    workspaceId: string,
    limit = 50,
  ): Promise<SubscriptionEventEntity[]> {
    if (!Types.ObjectId.isValid(workspaceId)) return [];
    const docs = await this.subscriptionEventModel
      .find({ workspace_id: new Types.ObjectId(workspaceId) })
      .sort({ created_at: -1 })
      .limit(limit)
      .exec();
    return docs.map(toSubscriptionEventEntity);
  }

  async seedInitialCatalogIfEmpty(): Promise<void> {
    const existingPlansCount = await this.planModel.countDocuments({}).exec();
    if (existingPlansCount > 0) {
      return;
    }

    for (const feature of INITIAL_FEATURE_CATALOG) {
      await this.upsertFeature({
        key: feature.key,
        type: feature.type,
        unit: feature.unit,
        description: feature.description,
        defaultValue: feature.defaultValue,
        allowedValues: feature.allowedValues,
        bucketKey: feature.bucketKey,
        overagePolicy: feature.overagePolicy,
        isPublic: feature.isPublic,
        sort: feature.sort,
      });
    }

    for (const planSeed of INITIAL_PLANS_SEED) {
      const existing = await this.findPlanByCode(planSeed.code);
      const plan =
        existing ??
        (await this.createPlan({
          code: planSeed.code,
          name: planSeed.name,
          description: planSeed.description,
          status: planSeed.status,
          visibility: planSeed.visibility,
          trialDays: planSeed.trialDays,
          isDefaultPlan: planSeed.isDefaultPlan,
          sort: planSeed.sort,
          entitlements: planSeed.entitlements,
        }));

      for (const price of planSeed.prices) {
        const active = await this.findActivePrice(plan.id, price.interval);
        if (!active) {
          await this.createPlanPrice({
            planId: plan.id,
            interval: price.interval,
            amount: price.amount,
          });
        }
      }
    }

    for (const pack of INITIAL_ADD_ON_PACKS_SEED) {
      await this.upsertAddOnPack({
        code: pack.code,
        name: pack.name,
        description: pack.description,
        bucketKey: pack.bucketKey,
        quantity: pack.quantity,
        priceAmount: pack.priceAmount,
        validityDays: pack.validityDays,
        isActive: true,
      });
    }
  }
}
