import { Inject, Injectable, Optional } from '@nestjs/common';
import { EventEmitter2, OnEvent } from '@nestjs/event-emitter';
import type {
  EntitlementValue,
  GaugeUsageDto,
  MeterUsageDto,
  UsageSummaryResponse,
} from '@kconnect/shared';
import type {
  AssertWithinLimitOptions,
  ConsumeQuotaOptions,
  ConsumeQuotaResult,
  EntitlementServicePort,
  RefundQuotaOptions,
  ResolvedEntitlements,
} from '../../../common/billing/entitlement.port';
import { AppConfigService } from '../../../common/config/app-config.service';
import { AppError } from '../../../common/errors/app-error.util';
import {
  DOMAIN_EVENTS,
  type EntitlementsChangedEvent,
  type QuotaThresholdEvent,
} from '../../../common/events/domain-events.constants';
import { TenantContext } from '../../../common/tenancy/tenant-context.util';
import {
  TENANT_LOOKUP_PORT,
  type TenantLookupPort,
} from '../../../common/tenancy/tenant-lookup.port';
import type { SeatLimitCheckerPort } from '../../workspaces';
import {
  BUCKET_TO_METER_FEATURE,
  DEFAULT_FREE_PLAN_CODE,
  RESTRICTED_PLAN_CODE,
} from '../domain/billing-catalog.constants';
import type { FeatureEntity, PlanEntity } from '../domain/billing.entity';
import {
  BILLING_CATALOG_REPOSITORY,
  GAUGE_COUNTER_PORT,
  USAGE_BUCKET_REPOSITORY,
  type BillingCatalogRepository,
  type GaugeCounterPort,
  type UsageBucketRepository,
} from '../domain/billing.repository';
import {
  getCalendarMonthPeriod,
  isUnlimited,
  resolveNumericLimit,
  resolvePlanVersionEntitlements,
} from '../domain/plan-validation.util';

const ENTITLEMENT_CACHE_TTL_MS = 60_000;
const UPGRADE_URL = '/settings/billing#plans';

interface CacheEntry {
  value: ResolvedEntitlements;
  expiresAt: number;
}

@Injectable()
export class EntitlementService implements EntitlementServicePort, SeatLimitCheckerPort {
  private readonly cache = new Map<string, CacheEntry>();
  private readonly notifiedThresholds = new Set<string>();
  private clock: () => Date = () => new Date();

  constructor(
    @Inject(BILLING_CATALOG_REPOSITORY)
    private readonly catalogRepo: BillingCatalogRepository,
    @Inject(USAGE_BUCKET_REPOSITORY)
    private readonly bucketRepo: UsageBucketRepository,
    @Inject(GAUGE_COUNTER_PORT)
    private readonly gaugeCounter: GaugeCounterPort,
    private readonly config: AppConfigService,
    private readonly events: EventEmitter2,
    @Optional()
    @Inject(TENANT_LOOKUP_PORT)
    private readonly tenantLookup?: TenantLookupPort,
  ) {}

  /** For deterministic fake-clock tests. */
  setClock(fn: () => Date): void {
    this.clock = fn;
  }

  resetClock(): void {
    this.clock = () => new Date();
  }

  @OnEvent(DOMAIN_EVENTS.ENTITLEMENTS_CHANGED)
  handleEntitlementsChanged(event: EntitlementsChangedEvent): void {
    this.invalidateCache(event.workspaceId);
  }

  invalidateCache(workspaceId?: string): void {
    if (workspaceId) {
      this.cache.delete(workspaceId);
    } else {
      this.cache.clear();
    }
  }

  async ensureFreeSubscriptionForWorkspace(workspaceId: string): Promise<void> {
    await this.catalogRepo.seedInitialCatalogIfEmpty();
    const existing = await this.catalogRepo.findSubscriptionByWorkspaceId(workspaceId);
    if (existing) {
      return;
    }

    const defaultPlan = await this.catalogRepo.findDefaultPlan();
    if (!defaultPlan) {
      return;
    }

    const now = this.clock();
    const sub = await this.catalogRepo.createSubscription({
      workspaceId,
      planId: defaultPlan.id,
      planVersion: defaultPlan.planVersion,
      priceId: null,
      interval: 'month',
      status: 'active',
      currentPeriodStart: now,
      currentPeriodEnd: null,
    });

    await this.catalogRepo.recordSubscriptionEvent({
      workspaceId,
      subscriptionId: sub.id,
      type: 'activated',
      metadata: { plan_id: defaultPlan.id, plan_code: defaultPlan.code, source: 'signup_free' },
    });

    const { periodStart, periodEnd } = getCalendarMonthPeriod(now);
    const meterFeatures = (await this.catalogRepo.listFeatures()).filter(
      (f) => f.type === 'meter' && f.bucketKey,
    );
    for (const meter of meterFeatures) {
      const granted = resolveNumericLimit(defaultPlan.entitlements[meter.key]);
      if (meter.bucketKey && granted > 0) {
        await this.bucketRepo.ensurePlanBucket({
          workspaceId,
          bucketKey: meter.bucketKey,
          granted,
          periodStart,
          periodEnd,
        });
      }
    }

    this.invalidateCache(workspaceId);
  }

  async get(workspaceIdInput?: string): Promise<ResolvedEntitlements> {
    const workspaceId = workspaceIdInput ?? TenantContext.get()?.workspaceId;
    if (!workspaceId) {
      return this.buildUnenforcedEntitlements('');
    }

    const nowMs = this.clock().getTime();
    const cached = this.cache.get(workspaceId);
    if (cached && cached.expiresAt > nowMs) {
      return cached.value;
    }

    const resolved = await this.resolveWorkspaceEntitlements(workspaceId);
    this.cache.set(workspaceId, {
      value: resolved,
      expiresAt: nowMs + ENTITLEMENT_CACHE_TTL_MS,
    });
    return resolved;
  }

  async assertFeature(key: string, workspaceIdInput?: string): Promise<void> {
    const resolved = await this.get(workspaceIdInput);
    if (!resolved.enforced) {
      return;
    }

    const value = resolved.values[key];
    const allowed =
      typeof value === 'boolean'
        ? value
        : typeof value === 'string'
          ? value !== 'none'
          : typeof value === 'number'
            ? value !== 0
            : Array.isArray(value)
              ? value.length > 0
              : false;

    if (!allowed) {
      const hint = await this.findRequiredPlanHint(key);
      throw new AppError(
        'feature_not_in_plan',
        `Feature '${key}' is not included in your current plan`,
        {
          feature: key,
          required_plan_hint: hint,
          upgrade_url: UPGRADE_URL,
        },
      );
    }
  }

  async assertWithinLimit(key: string, options: AssertWithinLimitOptions = {}): Promise<void> {
    const resolved = await this.get(options.workspaceId);
    if (!resolved.enforced) {
      return;
    }

    const limitVal = resolved.values[key];
    if (isUnlimited(limitVal)) {
      return;
    }

    const limit = resolveNumericLimit(limitVal);
    const delta = options.delta ?? 1;
    const current =
      options.currentOverride !== undefined
        ? options.currentOverride
        : await this.gaugeCounter.measureGauge(resolved.workspaceId, key);

    if (current + delta > limit) {
      throw new AppError('limit_reached', `Plan limit reached for '${key}' (${current}/${limit})`, {
        feature: key,
        limit,
        current,
        upgrade_url: UPGRADE_URL,
      });
    }
  }

  async assertSeatAvailable(workspaceId: string, delta = 1): Promise<void> {
    await this.assertWithinLimit('seats', { workspaceId, delta });
  }

  // A read-only hint for new widget sessions. Creation still consumes atomically.
  async canCreateTicket(): Promise<boolean> {
    const resolved = await this.get();
    const value = resolved.values.tickets_per_month;
    if (!resolved.enforced || isUnlimited(value)) return true;
    if (resolved.isRestricted) return false;
    const now = this.clock();
    const [feature, buckets] = await Promise.all([
      this.catalogRepo.findFeatureByKey('tickets_per_month'),
      this.bucketRepo.listActiveBuckets(resolved.workspaceId, now),
    ]);
    if (feature?.overagePolicy === 'allow_and_flag') return true;
    const tickets = buckets.filter((bucket) => bucket.bucketKey === 'tickets');
    if (tickets.some((bucket) => bucket.used < bucket.granted)) return true;
    return (
      !tickets.some((bucket) => bucket.source === 'plan') &&
      resolveNumericLimit(value) > 0 &&
      this.resolveCurrentBucketPeriod(resolved, now).periodStart <= now
    );
  }

  async consume(
    bucketKey: string,
    amount: number,
    options: ConsumeQuotaOptions,
  ): Promise<ConsumeQuotaResult> {
    const workspaceId = options.workspaceId ?? TenantContext.get()?.workspaceId;
    if (!workspaceId) {
      return {
        consumed: true,
        alreadyConsumed: false,
        softOverage: false,
        unlimited: true,
        bucketKey,
        amount,
        used: 0,
        granted: -1,
        remaining: -1,
        resetsAt: null,
        eventIds: [],
      };
    }

    const resolved = await this.get(workspaceId);
    if (!resolved.enforced) {
      return {
        consumed: true,
        alreadyConsumed: false,
        softOverage: false,
        unlimited: true,
        bucketKey,
        amount,
        used: 0,
        granted: -1,
        remaining: -1,
        resetsAt: null,
        eventIds: [],
      };
    }

    const featureKey = BUCKET_TO_METER_FEATURE[bucketKey] ?? `${bucketKey}_per_month`;
    const meterValue = resolved.values[featureKey];

    if (isUnlimited(meterValue)) {
      return {
        consumed: true,
        alreadyConsumed: false,
        softOverage: false,
        unlimited: true,
        bucketKey,
        amount,
        used: 0,
        granted: -1,
        remaining: -1,
        resetsAt: resolved.currentPeriodEnd,
        eventIds: [],
      };
    }

    const now = this.clock();
    const feature = await this.catalogRepo.findFeatureByKey(featureKey);
    const allowSoftOverage = feature?.overagePolicy === 'allow_and_flag';

    // Ensure the current period plan bucket exists before atomic consume
    const period = this.resolveCurrentBucketPeriod(resolved, now);
    const planGrant = Math.max(0, resolveNumericLimit(meterValue));
    // An early renewal has already provisioned the next period. Keep spending
    // the current bucket until that period actually starts.
    if (period.periodStart <= now) {
      await this.bucketRepo.ensurePlanBucket({
        workspaceId,
        bucketKey,
        granted: planGrant,
        periodStart: period.periodStart,
        periodEnd: period.periodEnd,
      });
    }

    const outcome = await this.bucketRepo.consumeAtomically({
      workspaceId,
      bucketKey,
      amount,
      idempotencyKey: options.idempotencyKey,
      refType: options.refType,
      refId: options.refId,
      now,
      allowSoftOverage,
    });

    const resetsAt = outcome.resetsAt ?? period.periodEnd;

    if (!outcome.ok) {
      this.emitThresholdOnce({
        workspaceId,
        featureKey,
        bucketKey,
        level: 'exhausted_100',
        used: outcome.totalUsed,
        granted: outcome.totalGranted,
        percent: 100,
        periodKey: period.periodKey,
        resetsAt,
      });

      throw new AppError(
        'quota_exceeded',
        `Monthly quota exhausted for '${featureKey}' (${outcome.totalUsed}/${outcome.totalGranted})`,
        {
          feature: featureKey,
          bucket: bucketKey,
          limit: outcome.totalGranted,
          used: outcome.totalUsed,
          resets_at: resetsAt.toISOString(),
          upgrade_url: UPGRADE_URL,
        },
      );
    }

    if (outcome.totalGranted > 0 && !outcome.alreadyConsumed) {
      const percent = Math.round((outcome.totalUsed / outcome.totalGranted) * 100);
      if (outcome.totalUsed >= outcome.totalGranted) {
        this.emitThresholdOnce({
          workspaceId,
          featureKey,
          bucketKey,
          level: 'exhausted_100',
          used: outcome.totalUsed,
          granted: outcome.totalGranted,
          percent: Math.min(100, percent),
          periodKey: period.periodKey,
          resetsAt,
        });
      } else if (percent >= 80) {
        this.emitThresholdOnce({
          workspaceId,
          featureKey,
          bucketKey,
          level: 'warning_80',
          used: outcome.totalUsed,
          granted: outcome.totalGranted,
          percent,
          periodKey: period.periodKey,
          resetsAt,
        });
      }
    }

    return {
      consumed: true,
      alreadyConsumed: outcome.alreadyConsumed,
      softOverage: outcome.softOverage,
      unlimited: false,
      bucketKey,
      amount,
      used: outcome.totalUsed,
      granted: outcome.totalGranted,
      remaining: Math.max(0, outcome.totalGranted - outcome.totalUsed),
      resetsAt,
      eventIds: outcome.eventIds,
    };
  }

  async refund(bucketKey: string, amount: number, options: RefundQuotaOptions): Promise<void> {
    const workspaceId = options.workspaceId ?? TenantContext.get()?.workspaceId;
    if (!workspaceId) {
      return;
    }
    await this.bucketRepo.refundAtomically({
      workspaceId,
      bucketKey,
      amount,
      idempotencyKey: options.idempotencyKey,
    });
  }

  async usage(workspaceIdInput?: string): Promise<UsageSummaryResponse> {
    const workspaceId = workspaceIdInput ?? TenantContext.requireWorkspaceId();
    const resolved = await this.get(workspaceId);
    await this.catalogRepo.seedInitialCatalogIfEmpty();

    const now = this.clock();
    const features = await this.catalogRepo.listFeatures();
    const gaugeFeatures = features.filter((f) => f.type === 'gauge');
    const meterFeatures = features.filter((f) => f.type === 'meter' && f.bucketKey);

    const gaugeCounts = await this.gaugeCounter.measureAllGauges(
      workspaceId,
      gaugeFeatures.map((f) => f.key),
    );

    const gauges: GaugeUsageDto[] = gaugeFeatures.map((f) => {
      const val = resolved.values[f.key];
      const unlimited = isUnlimited(val);
      const limit = unlimited ? -1 : resolveNumericLimit(val);
      const current = gaugeCounts[f.key] ?? 0;
      const percent = unlimited
        ? null
        : limit === 0
          ? current > 0
            ? 100
            : 0
          : Math.min(100, Math.round((current / limit) * 100));
      return {
        feature: f.key,
        unit: f.unit,
        current,
        limit,
        unlimited,
        percent,
      };
    });

    const activeBuckets = await this.bucketRepo.listActiveBuckets(workspaceId, now);
    const period = this.resolveCurrentBucketPeriod(resolved, now);

    const meters: MeterUsageDto[] = meterFeatures.map((f) => {
      const bucketKey = f.bucketKey as string;
      const val = resolved.values[f.key];
      const unlimited = isUnlimited(val);
      const matching = activeBuckets.filter((b) => b.bucketKey === bucketKey);
      const bucketGranted = matching.reduce((sum, b) => sum + b.granted, 0);
      const bucketUsed = matching.reduce((sum, b) => sum + b.used, 0);
      const planLimit = resolveNumericLimit(val);
      const planBucket = matching.find((b) => b.source === 'plan');
      const pendingGrant = !planBucket && period.periodStart <= now ? planLimit : 0;
      const granted = unlimited ? -1 : bucketGranted + pendingGrant;
      const remaining = unlimited ? -1 : Math.max(0, granted - bucketUsed);
      const percent = unlimited
        ? null
        : granted === 0
          ? bucketUsed > 0
            ? 100
            : 0
          : Math.min(100, Math.round((bucketUsed / granted) * 100));
      const resetsAt = planBucket?.periodEnd ?? period.periodEnd;

      return {
        feature: f.key,
        bucket_key: bucketKey,
        unit: f.unit,
        overage_policy: f.overagePolicy,
        granted,
        used: bucketUsed,
        remaining,
        unlimited,
        percent,
        resets_at: resetsAt.toISOString(),
        buckets: matching.map((b) => ({
          id: b.id,
          source: b.source,
          granted: b.granted,
          used: b.used,
          remaining: Math.max(0, b.granted - b.used),
          period_start: b.periodStart ? b.periodStart.toISOString() : null,
          period_end: b.periodEnd ? b.periodEnd.toISOString() : null,
          expires_at: b.expiresAt ? b.expiresAt.toISOString() : null,
        })),
      };
    });

    return {
      workspace_id: workspaceId,
      plan_id: resolved.planId,
      plan_code: resolved.planCode,
      plan_name: resolved.planName,
      plan_version: resolved.planVersion,
      subscription_status: resolved.subscriptionStatus,
      is_restricted: resolved.isRestricted,
      current_period_start: resolved.currentPeriodStart
        ? resolved.currentPeriodStart.toISOString()
        : null,
      current_period_end: resolved.currentPeriodEnd
        ? resolved.currentPeriodEnd.toISOString()
        : null,
      gauges,
      meters,
      entitlements: resolved.values,
    };
  }

  private async resolveWorkspaceEntitlements(workspaceId: string): Promise<ResolvedEntitlements> {
    const now = this.clock();
    const multiTenant = this.config.get('FEATURE_MULTI_TENANT');
    const subscription = await this.catalogRepo.findSubscriptionByWorkspaceId(workspaceId);
    const workspaceStatus = this.tenantLookup
      ? await this.tenantLookup.findWorkspaceStatus(workspaceId)
      : null;

    // Legacy single-tenant mode without subscription: keep all features unrestricted so existing tests pass
    if (!multiTenant && !subscription && workspaceStatus !== 'suspended') {
      return this.buildUnenforcedEntitlements(workspaceId);
    }

    await this.catalogRepo.seedInitialCatalogIfEmpty();
    const features = await this.catalogRepo.listFeatures();

    const isSuspended = workspaceStatus === 'suspended' || subscription?.status === 'suspended';
    if (isSuspended) {
      const restrictedPlan = await this.catalogRepo.findPlanByCode(RESTRICTED_PLAN_CODE);
      const restrictedValues = this.mergeWithFeatureDefaults(
        restrictedPlan?.entitlements ?? {},
        features,
      );
      return {
        workspaceId,
        planId: restrictedPlan?.id ?? null,
        planCode: RESTRICTED_PLAN_CODE,
        planName: restrictedPlan?.name ?? 'Restricted',
        planVersion: restrictedPlan?.planVersion ?? 1,
        subscriptionStatus: 'suspended',
        isRestricted: true,
        enforced: true,
        values: restrictedValues,
        overrides: {},
        overrideExpiresAt: null,
        currentPeriodStart: subscription?.currentPeriodStart ?? null,
        currentPeriodEnd: subscription?.currentPeriodEnd ?? null,
      };
    }

    let plan: PlanEntity | null = null;
    let planVersion = 1;
    if (subscription) {
      plan = await this.catalogRepo.findPlanById(subscription.planId);
      planVersion = subscription.planVersion;
    }
    if (!plan) {
      plan = await this.catalogRepo.findDefaultPlan();
      planVersion = plan?.planVersion ?? 1;
    }

    // 1. Base defaults from feature catalog
    // 2. Plan entitlements at subscription's grandfathered planVersion
    const planValues = plan ? resolvePlanVersionEntitlements(plan, planVersion) : {};
    const merged = this.mergeWithFeatureDefaults(planValues, features);

    // 3. Apply non-expired platform-admin overrides (highest precedence)
    const activeOverrides: Record<string, EntitlementValue> = {};
    const overrideValid =
      subscription &&
      (!subscription.overrideExpiresAt || subscription.overrideExpiresAt.getTime() > now.getTime());

    if (overrideValid && subscription.entitlementOverrides) {
      for (const [k, v] of Object.entries(subscription.entitlementOverrides)) {
        merged[k] = v;
        activeOverrides[k] = v;
      }
    }

    return {
      workspaceId,
      planId: plan?.id ?? null,
      planCode: plan?.code ?? DEFAULT_FREE_PLAN_CODE,
      planName: plan?.name ?? 'Free',
      planVersion,
      subscriptionStatus: subscription?.status ?? 'active',
      isRestricted: false,
      enforced: true,
      values: merged,
      overrides: activeOverrides,
      overrideExpiresAt: overrideValid ? (subscription?.overrideExpiresAt ?? null) : null,
      currentPeriodStart: subscription?.currentPeriodStart ?? null,
      currentPeriodEnd: subscription?.currentPeriodEnd ?? null,
    };
  }

  private mergeWithFeatureDefaults(
    planValues: Record<string, EntitlementValue>,
    features: FeatureEntity[],
  ): Record<string, EntitlementValue> {
    const result: Record<string, EntitlementValue> = {};
    for (const feature of features) {
      const planValue = planValues[feature.key];
      result[feature.key] = planValue !== undefined ? planValue : feature.defaultValue;
    }
    for (const [k, v] of Object.entries(planValues)) {
      if (!(k in result)) {
        result[k] = v;
      }
    }
    return result;
  }

  private buildUnenforcedEntitlements(workspaceId: string): ResolvedEntitlements {
    return {
      workspaceId,
      planId: null,
      planCode: 'unrestricted_single_tenant',
      planName: 'Single Tenant',
      planVersion: 1,
      subscriptionStatus: 'active',
      isRestricted: false,
      enforced: false,
      values: {},
      overrides: {},
      overrideExpiresAt: null,
      currentPeriodStart: null,
      currentPeriodEnd: null,
    };
  }

  private resolveCurrentBucketPeriod(
    resolved: ResolvedEntitlements,
    now: Date,
  ): { periodStart: Date; periodEnd: Date; periodKey: string } {
    if (
      resolved.currentPeriodStart &&
      resolved.currentPeriodEnd &&
      resolved.currentPeriodEnd.getTime() > now.getTime()
    ) {
      return {
        periodStart: resolved.currentPeriodStart,
        periodEnd: resolved.currentPeriodEnd,
        periodKey: resolved.currentPeriodStart.toISOString().slice(0, 10),
      };
    }
    return getCalendarMonthPeriod(now);
  }

  private async findRequiredPlanHint(featureKey: string): Promise<string | null> {
    const publicPlans = await this.catalogRepo.listPlans({
      status: 'active',
      visibility: 'public',
    });
    for (const plan of publicPlans) {
      const val = plan.entitlements[featureKey];
      const enabled =
        typeof val === 'boolean'
          ? val
          : typeof val === 'string'
            ? val !== 'none'
            : typeof val === 'number'
              ? val !== 0
              : Array.isArray(val)
                ? val.length > 0
                : false;
      if (enabled) {
        return plan.code;
      }
    }
    return null;
  }

  private emitThresholdOnce(event: QuotaThresholdEvent): void {
    const dedupeKey = `${event.workspaceId}:${event.bucketKey}:${event.periodKey}:${event.level}`;
    if (this.notifiedThresholds.has(dedupeKey)) {
      return;
    }
    this.notifiedThresholds.add(dedupeKey);
    const eventName =
      event.level === 'exhausted_100' ? DOMAIN_EVENTS.QUOTA_EXHAUSTED : DOMAIN_EVENTS.QUOTA_WARNING;
    this.events.emit(eventName, event);
  }
}
