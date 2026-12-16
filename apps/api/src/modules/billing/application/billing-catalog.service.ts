import { createHash } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import type {
  AddOnPackDto,
  BillingInterval,
  EntitlementValue,
  FeatureDto,
  PlanDto,
  PlanPriceDto,
  PlanStatus,
  PlanVisibility,
  PublicPlansResponse,
} from '@kconnect/shared';
import { AppError } from '../../../common/errors/app-error.util';
import {
  DOMAIN_EVENTS,
  type EntitlementsChangedEvent,
} from '../../../common/events/domain-events.constants';
import type {
  AddOnPackEntity,
  FeatureEntity,
  PlanEntity,
  PlanPriceEntity,
} from '../domain/billing.entity';
import {
  BILLING_CATALOG_REPOSITORY,
  GAUGE_COUNTER_PORT,
  type BillingCatalogRepository,
  type CreatePlanInput,
  type GaugeCounterPort,
  type UpsertAddOnPackInput,
  type UpsertFeatureInput,
} from '../domain/billing.repository';
import {
  isUnlimited,
  resolveNumericLimit,
  validatePlanArchivingRules,
  validatePlanEntitlementsMap,
  validatePlanPublishingRules,
} from '../domain/plan-validation.util';

export function presentFeature(entity: FeatureEntity): FeatureDto {
  return {
    id: entity.id,
    key: entity.key,
    type: entity.type,
    unit: entity.unit,
    description: entity.description,
    default_value: entity.defaultValue,
    allowed_values: entity.allowedValues,
    bucket_key: entity.bucketKey,
    overage_policy: entity.overagePolicy,
    is_public: entity.isPublic,
    sort: entity.sort,
    created_at: entity.createdAt.toISOString(),
    updated_at: entity.updatedAt.toISOString(),
    version: entity.version,
  };
}

export function presentPlanPrice(entity: PlanPriceEntity): PlanPriceDto {
  return {
    id: entity.id,
    plan_id: entity.planId,
    interval: entity.interval,
    currency: entity.currency,
    amount: entity.amount,
    is_active: entity.isActive,
    created_at: entity.createdAt.toISOString(),
  };
}

export function presentPlan(entity: PlanEntity, prices?: PlanPriceEntity[]): PlanDto {
  return {
    id: entity.id,
    code: entity.code,
    name: entity.name,
    description: entity.description,
    status: entity.status,
    visibility: entity.visibility,
    trial_days: entity.trialDays,
    is_default_plan: entity.isDefaultPlan,
    sort: entity.sort,
    entitlements: entity.entitlements,
    ...(prices ? { prices: prices.map(presentPlanPrice) } : {}),
    version: entity.planVersion,
    created_at: entity.createdAt.toISOString(),
    updated_at: entity.updatedAt.toISOString(),
  };
}

export function presentAddOnPack(entity: AddOnPackEntity): AddOnPackDto {
  return {
    id: entity.id,
    code: entity.code,
    name: entity.name,
    description: entity.description,
    bucket_key: entity.bucketKey,
    quantity: entity.quantity,
    price_amount: entity.priceAmount,
    currency: entity.currency,
    validity_days: entity.validityDays,
    is_active: entity.isActive,
    created_at: entity.createdAt.toISOString(),
    updated_at: entity.updatedAt.toISOString(),
  };
}

export interface PlanMigrationDryRunItem {
  workspace_id: string;
  current_plan_version: number;
  target_plan_version: number;
  exceeded_gauges: Array<{ feature: string; current: number; new_limit: number }>;
}

@Injectable()
export class BillingCatalogService {
  constructor(
    @Inject(BILLING_CATALOG_REPOSITORY)
    private readonly catalogRepo: BillingCatalogRepository,
    @Inject(GAUGE_COUNTER_PORT)
    private readonly gaugeCounter: GaugeCounterPort,
    private readonly events: EventEmitter2,
  ) {}

  async getPublicPlans(): Promise<PublicPlansResponse> {
    await this.catalogRepo.seedInitialCatalogIfEmpty();
    const [plans, features, prices, addOnPacks] = await Promise.all([
      this.catalogRepo.listPlans({ status: 'active', visibility: 'public' }),
      this.catalogRepo.listFeatures(),
      this.catalogRepo.listPlanPrices(undefined, true),
      this.catalogRepo.listAddOnPacks(true),
    ]);

    const pricesByPlan = new Map<string, PlanPriceEntity[]>();
    for (const price of prices) {
      const list = pricesByPlan.get(price.planId) ?? [];
      list.push(price);
      pricesByPlan.set(price.planId, list);
    }

    return {
      plans: plans.map((p) => presentPlan(p, pricesByPlan.get(p.id) ?? [])),
      features: features.filter((f) => f.isPublic).map(presentFeature),
      add_on_packs: addOnPacks.map(presentAddOnPack),
    };
  }

  async listAllFeatures(): Promise<FeatureEntity[]> {
    await this.catalogRepo.seedInitialCatalogIfEmpty();
    return this.catalogRepo.listFeatures();
  }

  async upsertFeature(input: UpsertFeatureInput): Promise<FeatureEntity> {
    return this.catalogRepo.upsertFeature(input);
  }

  async listAllPlans(): Promise<Array<{ plan: PlanEntity; prices: PlanPriceEntity[] }>> {
    await this.catalogRepo.seedInitialCatalogIfEmpty();
    const [plans, prices] = await Promise.all([
      this.catalogRepo.listPlans(),
      this.catalogRepo.listPlanPrices(),
    ]);
    const pricesByPlan = new Map<string, PlanPriceEntity[]>();
    for (const p of prices) {
      const list = pricesByPlan.get(p.planId) ?? [];
      list.push(p);
      pricesByPlan.set(p.planId, list);
    }
    return plans.map((plan) => ({ plan, prices: pricesByPlan.get(plan.id) ?? [] }));
  }

  async createPlan(input: CreatePlanInput): Promise<PlanEntity> {
    const existing = await this.catalogRepo.findPlanByCode(input.code);
    if (existing) {
      throw new AppError('duplicate_resource', `Plan code '${input.code}' already exists`);
    }
    const catalog = await this.catalogRepo.listFeatures();
    if (catalog.length > 0 && Object.keys(input.entitlements).length > 0) {
      const issues = validatePlanEntitlementsMap(input.entitlements, catalog);
      if (issues.length > 0 && input.status === 'active') {
        throw new AppError(
          'business_rule_violated',
          'Plan entitlements failed catalog validation',
          issues.map((i) => ({ field: `entitlements.${i.featureKey}`, issue: i.reason })),
        );
      }
    }
    return this.catalogRepo.createPlan(input);
  }

  async updatePlan(
    planId: string,
    patch: {
      name?: string;
      description?: string;
      visibility?: PlanVisibility;
      trialDays?: number;
      isDefaultPlan?: boolean;
      sort?: number;
      entitlements?: Record<string, EntitlementValue>;
    },
  ): Promise<PlanEntity> {
    const existing = await this.catalogRepo.findPlanById(planId);
    if (!existing) {
      throw new AppError('not_found', 'Plan not found');
    }

    if (patch.entitlements) {
      const catalog = await this.catalogRepo.listFeatures();
      const issues = validatePlanEntitlementsMap(patch.entitlements, catalog);
      if (issues.length > 0) {
        throw new AppError(
          'business_rule_violated',
          'Plan entitlements failed catalog validation',
          issues.map((i) => ({ field: `entitlements.${i.featureKey}`, issue: i.reason })),
        );
      }
    }

    // Active plan entitlement edits bump plan_version so existing subscribers stay grandfathered (docs/18 §3)
    const bumpPlanVersion = Boolean(patch.entitlements && existing.status === 'active');
    const updated = await this.catalogRepo.updatePlan(planId, {
      ...patch,
      bumpPlanVersion,
    });
    if (!updated) {
      throw new AppError('not_found', 'Plan not found');
    }
    return updated;
  }

  async publishPlan(planId: string): Promise<PlanEntity> {
    const target = await this.catalogRepo.findPlanById(planId);
    if (!target) {
      throw new AppError('not_found', 'Plan not found');
    }

    const [allPlans, catalog] = await Promise.all([
      this.catalogRepo.listPlans(),
      this.catalogRepo.listFeatures(),
    ]);

    const errors = validatePlanPublishingRules({
      targetPlan: target,
      allPlans,
      catalog,
    });
    if (errors.length > 0) {
      throw new AppError(
        'business_rule_violated',
        `Cannot publish plan '${target.code}': ${errors[0]}`,
        errors.map((issue) => ({ field: 'plan', issue })),
      );
    }

    const updated = await this.catalogRepo.updatePlan(planId, { status: 'active' });
    if (!updated) {
      throw new AppError('not_found', 'Plan not found');
    }
    return updated;
  }

  async archivePlan(planId: string): Promise<PlanEntity> {
    const target = await this.catalogRepo.findPlanById(planId);
    if (!target) {
      throw new AppError('not_found', 'Plan not found');
    }

    const err = validatePlanArchivingRules(target);
    if (err) {
      throw new AppError('business_rule_violated', err);
    }

    const updated = await this.catalogRepo.updatePlan(planId, { status: 'archived' });
    if (!updated) {
      throw new AppError('not_found', 'Plan not found');
    }
    return updated;
  }

  async createPlanPrice(
    planId: string,
    interval: BillingInterval,
    amount: number,
  ): Promise<PlanPriceEntity> {
    const plan = await this.catalogRepo.findPlanById(planId);
    if (!plan) {
      throw new AppError('not_found', 'Plan not found');
    }
    if (!Number.isInteger(amount) || amount < 0) {
      throw new AppError('validation_failed', 'Price amount must be a non-negative integer VND');
    }
    return this.catalogRepo.createPlanPrice({ planId, interval, amount });
  }

  async upsertAddOnPack(input: UpsertAddOnPackInput): Promise<AddOnPackEntity> {
    return this.catalogRepo.upsertAddOnPack(input);
  }

  async listAddOnPacks(onlyActive?: boolean): Promise<AddOnPackEntity[]> {
    await this.catalogRepo.seedInitialCatalogIfEmpty();
    return this.catalogRepo.listAddOnPacks(onlyActive);
  }

  async migrateSubscribers(
    planId: string,
    options: {
      dryRun: boolean;
      actorUserId?: string;
      reason?: string;
      previewHash?: string;
      deferNotification?: boolean;
    },
  ): Promise<{
    plan_id: string;
    target_version: number;
    dry_run: boolean;
    preview_hash: string;
    affected_count: number;
    migrated_count: number;
    workspaces: PlanMigrationDryRunItem[];
  }> {
    const plan = await this.catalogRepo.findPlanById(planId);
    if (!plan) {
      throw new AppError('not_found', 'Plan not found');
    }

    const [subs, features] = await Promise.all([
      this.catalogRepo.listSubscriptions({ planId }),
      this.catalogRepo.listFeatures(),
    ]);
    const gaugeKeys = features
      .filter((f) => f.type === 'gauge' || f.key === 'storage_mb')
      .map((f) => f.key)
      .sort();
    const now = new Date();
    const outdated = subs.filter((s) => s.planVersion !== plan.planVersion);

    const workspaces: PlanMigrationDryRunItem[] = [];
    for (const sub of outdated) {
      const counts = await this.gaugeCounter.measureAllGauges(sub.workspaceId, gaugeKeys);
      const exceeded: Array<{ feature: string; current: number; new_limit: number }> = [];
      const overrides =
        sub.overrideExpiresAt && sub.overrideExpiresAt <= now ? {} : sub.entitlementOverrides;
      for (const key of gaugeKeys) {
        const val = overrides[key] ?? plan.entitlements[key];
        if (!isUnlimited(val)) {
          const limit = resolveNumericLimit(val);
          const current = counts[key] ?? 0;
          if (current > limit) {
            exceeded.push({ feature: key, current, new_limit: limit });
          }
        }
      }
      workspaces.push({
        workspace_id: sub.workspaceId,
        current_plan_version: sub.planVersion,
        target_plan_version: plan.planVersion,
        exceeded_gauges: exceeded,
      });
    }

    workspaces.sort((a, b) => a.workspace_id.localeCompare(b.workspace_id));
    const previewHash = createHash('sha256')
      .update(JSON.stringify([plan.id, plan.planVersion, workspaces]))
      .digest('hex');
    if (!options.dryRun && options.previewHash && options.previewHash !== previewHash) {
      throw new AppError(
        'version_conflict',
        'Subscribers or limits changed. Run the preview again.',
      );
    }
    let migratedCount = 0;
    if (!options.dryRun && outdated.length > 0) {
      migratedCount = await this.catalogRepo.migrateSubscriptionsToPlanVersion(
        planId,
        plan.planVersion,
      );
      for (const sub of outdated) {
        await this.catalogRepo.recordSubscriptionEvent({
          workspaceId: sub.workspaceId,
          subscriptionId: sub.id,
          type: 'plan_migrated',
          actorUserId: options.actorUserId ?? null,
          reason: options.reason ?? null,
          metadata: {
            from_version: sub.planVersion,
            to_version: plan.planVersion,
          },
        });
      }
      if (!options.deferNotification) await this.notifyPlanMigration(workspaces);
    }

    return {
      plan_id: plan.id,
      target_version: plan.planVersion,
      dry_run: options.dryRun,
      preview_hash: previewHash,
      affected_count: outdated.length,
      migrated_count: migratedCount,
      workspaces,
    };
  }
  async notifyPlanMigration(workspaces: PlanMigrationDryRunItem[]) {
    for (const { workspace_id } of workspaces) {
      await this.events.emitAsync(DOMAIN_EVENTS.ENTITLEMENTS_CHANGED, {
        workspaceId: workspace_id,
        reason: 'plan_migrated',
      } satisfies EntitlementsChangedEvent);
    }
  }
}

export type { PlanStatus };
