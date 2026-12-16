import { Inject, Injectable } from '@nestjs/common';
import type { AddOnPackDto, FeatureDto, PlanDto, PlanPriceDto } from '@kconnect/shared';
import { AppError } from '../../../common/errors/app-error.util';
import {
  BILLING_CATALOG_REPOSITORY,
  type BillingCatalogRepository,
  BillingCatalogService,
  presentFeature,
  presentPlan,
  presentPlanPrice,
  presentAddOnPack,
  validateEntitlementValueForType,
  RESTRICTED_PLAN_CODE,
} from '../../billing';
import {
  PLATFORM_REPOSITORY,
  type PlatformRepository,
  type AdminActor,
} from '../domain/platform.repository';

type Write<T> = Omit<T, 'id' | 'created_at' | 'updated_at' | 'version' | 'currency'> & {
  reason: string;
};
type PlanFields = Pick<
  PlanDto,
  'name' | 'description' | 'sort' | 'visibility' | 'trial_days' | 'entitlements'
>;

@Injectable()
export class AdminCatalogService {
  constructor(
    @Inject(PLATFORM_REPOSITORY) private readonly audit: PlatformRepository,
    @Inject(BILLING_CATALOG_REPOSITORY) private readonly repo: BillingCatalogRepository,
    private readonly catalog: BillingCatalogService,
  ) {}

  private async requirePlan(planId: string) {
    const plan = await this.repo.findPlanById(planId);
    if (!plan) throw new AppError('not_found', 'Plan not found');
    return plan;
  }

  feature(actor: AdminActor, input: Write<FeatureDto>) {
    return this.audit.execute(
      { actor, action: 'features.upsert', targetId: input.key, reason: input.reason, input },
      async () => {
        await this.repo.seedInitialCatalogIfEmpty();
        const existing = await this.repo.findFeatureByKey(input.key);
        const issue = validateEntitlementValueForType(
          input.type,
          input.default_value,
          input.allowed_values,
        );
        if (issue) throw new AppError('validation_failed', issue);
        if (existing && (existing.type !== input.type || existing.bucketKey !== input.bucket_key)) {
          throw new AppError('business_rule_violated', 'Feature type and bucket are immutable');
        }
        if ((input.type === 'meter') !== Boolean(input.bucket_key)) {
          throw new AppError('validation_failed', 'Only meters require a bucket key');
        }
        if (existing) {
          const plans = await this.repo.listPlans({ status: 'active' });
          for (const plan of plans) {
            const value = plan.entitlements[input.key];
            if (
              value !== undefined &&
              validateEntitlementValueForType(input.type, value, input.allowed_values)
            ) {
              throw new AppError(
                'business_rule_violated',
                'Feature values conflict with active plan ' + plan.code,
              );
            }
          }
        }
        const updated = await this.catalog.upsertFeature({
          key: input.key,
          type: input.type,
          unit: input.unit,
          description: input.description,
          defaultValue: input.default_value,
          allowedValues: input.allowed_values,
          bucketKey: input.bucket_key,
          overagePolicy: input.overage_policy,
          isPublic: input.is_public,
          sort: input.sort,
        });
        return {
          before: existing ? presentFeature(existing) : null,
          after: presentFeature(updated),
        };
      },
    );
  }

  create(actor: AdminActor, input: Write<PlanFields & { code: string }>) {
    return this.audit.execute(
      { actor, action: 'plans.create', targetId: input.code, reason: input.reason, input },
      async () => {
        await this.repo.seedInitialCatalogIfEmpty();
        const plan = await this.catalog.createPlan({
          code: input.code,
          name: input.name,
          description: input.description,
          status: 'draft',
          visibility: input.visibility,
          isDefaultPlan: false,
          trialDays: input.trial_days,
          sort: input.sort,
          entitlements: input.entitlements,
        });
        return { before: null, after: presentPlan(plan) };
      },
    );
  }

  update(actor: AdminActor, targetId: string, input: Write<Partial<PlanFields>>) {
    return this.audit.execute(
      { actor, action: 'plans.update', targetId, reason: input.reason, input },
      async () => {
        const plan = await this.requirePlan(targetId);
        if (
          (plan.code === RESTRICTED_PLAN_CODE && input.visibility === 'public') ||
          (plan.isDefaultPlan && input.visibility === 'private')
        ) {
          throw new AppError('business_rule_violated', 'System plan visibility cannot be changed');
        }
        const after = await this.catalog.updatePlan(targetId, {
          name: input.name,
          description: input.description,
          visibility: input.visibility,
          trialDays: input.trial_days,
          sort: input.sort,
          entitlements: input.entitlements,
        });
        return { before: presentPlan(plan), after: presentPlan(after) };
      },
    );
  }

  transition(actor: AdminActor, targetId: string, action: 'publish' | 'archive', reason: string) {
    return this.audit.execute(
      { actor, action: 'plans.' + action, targetId, reason, input: {} },
      async () => {
        const before = presentPlan(await this.requirePlan(targetId));
        const after =
          action === 'publish'
            ? await this.catalog.publishPlan(targetId)
            : await this.catalog.archivePlan(targetId);
        return { before, after: presentPlan(after) };
      },
    );
  }

  price(
    actor: AdminActor,
    targetId: string,
    input: Write<Pick<PlanPriceDto, 'interval' | 'amount'>>,
  ) {
    return this.audit.execute(
      { actor, action: 'plans.price', targetId, reason: input.reason, input },
      async () => {
        const plan = await this.requirePlan(targetId);
        if (plan.isDefaultPlan || plan.code === RESTRICTED_PLAN_CODE) {
          throw new AppError('business_rule_violated', 'System plans cannot be priced');
        }
        const existing = await this.repo.findActivePrice(targetId, input.interval);
        const created = await this.catalog.createPlanPrice(targetId, input.interval, input.amount);
        return {
          before: existing ? presentPlanPrice(existing) : null,
          after: presentPlanPrice(created),
        };
      },
    );
  }

  migrate(
    actor: AdminActor,
    targetId: string,
    input: { dry_run: boolean; reason: string; preview_hash?: string },
  ) {
    return this.audit.execute(
      { actor, action: 'plans.migrate_subscribers', targetId, reason: input.reason, input },
      async () => {
        const plan = await this.requirePlan(targetId);
        if (plan.status !== 'active')
          throw new AppError(
            'business_rule_violated',
            'Only active plans support subscriber migration',
          );
        const after = await this.catalog.migrateSubscribers(targetId, {
          dryRun: input.dry_run,
          previewHash: input.preview_hash,
          deferNotification: true,
          actorUserId: actor.id,
          reason: input.reason,
        });
        return {
          before: after.workspaces.map(({ workspace_id, current_plan_version }) => ({
            workspace_id,
            current_plan_version,
          })),
          after,
          onCommit: after.migrated_count
            ? () => this.catalog.notifyPlanMigration(after.workspaces)
            : undefined,
        };
      },
    );
  }

  pack(actor: AdminActor, input: Write<AddOnPackDto>, id?: string) {
    return this.audit.execute(
      {
        actor,
        action: id ? 'add_on_packs.update' : 'add_on_packs.create',
        targetId: id ?? input.code,
        reason: input.reason,
        input,
      },
      async () => {
        await this.repo.seedInitialCatalogIfEmpty();
        const existing = id
          ? await this.repo.findAddOnPackById(id)
          : await this.repo.findAddOnPackByCode(input.code);
        if (id && !existing) throw new AppError('not_found', 'Pack not found');
        if (!id && existing) throw new AppError('duplicate_resource', 'Pack code already in use');
        if (existing && existing.code !== input.code)
          throw new AppError('validation_failed', 'Pack code cannot change');
        const features = await this.repo.listFeatures();
        if (!features.some((f) => f.type === 'meter' && f.bucketKey === input.bucket_key)) {
          throw new AppError('validation_failed', 'Unknown meter bucket');
        }
        const after = await this.catalog.upsertAddOnPack({
          code: input.code,
          name: input.name,
          description: input.description,
          bucketKey: input.bucket_key,
          quantity: input.quantity,
          priceAmount: input.price_amount,
          validityDays: input.validity_days,
          isActive: input.is_active,
        });
        return {
          before: existing ? presentAddOnPack(existing) : null,
          after: presentAddOnPack(after),
        };
      },
    );
  }
}
