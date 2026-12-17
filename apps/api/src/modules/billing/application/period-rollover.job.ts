import { MetricsService } from '../../../common/observability/metrics.service';
import {
  Inject,
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
  Optional,
} from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { AppConfigService } from '../../../common/config/app-config.service';
import {
  DOMAIN_EVENTS,
  type EntitlementsChangedEvent,
} from '../../../common/events/domain-events.constants';
import { JOB_LOCK_PORT, type JobLockPort } from '../../../common/jobs/job-lock.port';
import { PlatformScope } from '../../../common/tenancy/platform-scope.util';
import {
  BILLING_CATALOG_REPOSITORY,
  USAGE_BUCKET_REPOSITORY,
  type BillingCatalogRepository,
  type BucketDriftRecord,
  type UsageBucketRepository,
} from '../domain/billing.repository';
import {
  getCalendarMonthPeriod,
  isUnlimited,
  resolveNumericLimit,
  resolvePlanVersionEntitlements,
} from '../domain/plan-validation.util';

const ROLLOVER_INTERVAL_MS = 5 * 60 * 1000; // every 5 min (docs/18 §5.2)
const RECONCILE_INTERVAL_MS = 24 * 60 * 60 * 1000; // nightly
const LOCK_OWNER_ID = `billing-worker-${process.pid}`;

export interface PeriodRolloverRunResult {
  subscriptionsScanned: number;
  bucketsEnsured: number;
  expiredOverridesCleared: number;
}

@Injectable()
export class PeriodRolloverJob implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(PeriodRolloverJob.name);
  private rolloverTimer: NodeJS.Timeout | null = null;
  private reconcileTimer: NodeJS.Timeout | null = null;

  constructor(
    private readonly metrics: MetricsService,
    @Inject(BILLING_CATALOG_REPOSITORY)
    private readonly catalogRepo: BillingCatalogRepository,
    @Inject(USAGE_BUCKET_REPOSITORY)
    private readonly bucketRepo: UsageBucketRepository,
    private readonly config: AppConfigService,
    private readonly events: EventEmitter2,
    @Optional()
    @Inject(JOB_LOCK_PORT)
    private readonly jobLock?: JobLockPort,
  ) {}

  onModuleInit(): void {
    if (this.config.get('NODE_ENV') === 'test' || !this.config.get('ENABLE_SCHEDULED_JOBS')) {
      return;
    }
    this.rolloverTimer = setInterval(() => {
      void this.runPeriodRollover().catch((error: unknown) => {
        this.metrics.recordBillingEvent('quota_failure');
        this.logger.error('Quota rollover failed', error);
      });
    }, ROLLOVER_INTERVAL_MS);
    this.rolloverTimer.unref();

    this.reconcileTimer = setInterval(() => {
      void this.runUsageReconciliation().catch((error: unknown) => {
        this.metrics.recordBillingEvent('quota_failure');
        this.logger.error('Usage reconciliation failed', error);
      });
    }, RECONCILE_INTERVAL_MS);
    this.reconcileTimer.unref();
  }

  onModuleDestroy(): void {
    if (this.rolloverTimer) clearInterval(this.rolloverTimer);
    if (this.reconcileTimer) clearInterval(this.reconcileTimer);
  }

  /**
   * Provisions fresh period plan buckets (no rollover of unused plan units) and clears expired
   * entitlement overrides across active workspaces (T6.6.3, docs/18 §5.2).
   */
  async runPeriodRollover(now: Date = new Date()): Promise<PeriodRolloverRunResult> {
    const acquired = this.jobLock
      ? await this.jobLock.acquire('billing:period_rollover', LOCK_OWNER_ID, 60_000, now)
      : true;
    if (!acquired) {
      return { subscriptionsScanned: 0, bucketsEnsured: 0, expiredOverridesCleared: 0 };
    }

    try {
      return await PlatformScope.run(
        { reason: 'PeriodRolloverJob: provision period plan buckets and expire overrides' },
        async () => {
          const [subscriptions, features, plans] = await Promise.all([
            this.catalogRepo.listSubscriptions(),
            this.catalogRepo.listFeatures(),
            this.catalogRepo.listPlans(),
          ]);

          const planById = new Map(plans.map((p) => [p.id, p]));
          const meterFeatures = features.filter((f) => f.type === 'meter' && f.bucketKey);

          let bucketsEnsured = 0;
          let expiredOverridesCleared = 0;

          for (const sub of subscriptions) {
            if (sub.status === 'suspended') {
              continue;
            }

            // Clear expired admin entitlement overrides
            if (
              sub.overrideExpiresAt &&
              sub.overrideExpiresAt.getTime() <= now.getTime() &&
              Object.keys(sub.entitlementOverrides).length > 0
            ) {
              await this.catalogRepo.updateSubscription(sub.id, {
                entitlementOverrides: {},
                overrideExpiresAt: null,
              });
              await this.catalogRepo.recordSubscriptionEvent({
                workspaceId: sub.workspaceId,
                subscriptionId: sub.id,
                type: 'override_cleared',
                reason: 'Entitlement override expired automatically',
              });
              this.events.emit(DOMAIN_EVENTS.ENTITLEMENTS_CHANGED, {
                workspaceId: sub.workspaceId,
                reason: 'override_expired',
              } satisfies EntitlementsChangedEvent);
              expiredOverridesCleared += 1;
            }

            const plan = planById.get(sub.planId);
            if (!plan) {
              continue;
            }

            const planEntitlements = resolvePlanVersionEntitlements(plan, sub.planVersion);
            const hasActivePaidPeriod =
              sub.currentPeriodEnd !== null && sub.currentPeriodEnd.getTime() > now.getTime();
            const period = hasActivePaidPeriod
              ? {
                  periodStart: sub.currentPeriodStart,
                  periodEnd: sub.currentPeriodEnd as Date,
                }
              : getCalendarMonthPeriod(now);

            for (const meter of meterFeatures) {
              const val = planEntitlements[meter.key];
              if (isUnlimited(val) || !meter.bucketKey) {
                continue;
              }
              const granted = resolveNumericLimit(val);
              if (granted > 0) {
                await this.bucketRepo.ensurePlanBucket({
                  workspaceId: sub.workspaceId,
                  bucketKey: meter.bucketKey,
                  granted,
                  periodStart: period.periodStart,
                  periodEnd: period.periodEnd,
                });
                bucketsEnsured += 1;
              }
            }
          }

          this.metrics.recordQuotaRollover();
          return {
            subscriptionsScanned: subscriptions.length,
            bucketsEnsured,
            expiredOverridesCleared,
          };
        },
      );
    } finally {
      if (this.jobLock) {
        await this.jobLock.release('billing:period_rollover', LOCK_OWNER_ID);
      }
    }
  }

  /**
   * Nightly reconciler comparing `usage_buckets.used` with `usage_events` sum.
   * Logs drift without silently mutating billing data (docs/18 §5.2).
   */
  async runUsageReconciliation(now: Date = new Date()): Promise<BucketDriftRecord[]> {
    const acquired = this.jobLock
      ? await this.jobLock.acquire('billing:usage_reconcile', LOCK_OWNER_ID, 120_000, now)
      : true;
    if (!acquired) {
      return [];
    }

    try {
      return await PlatformScope.run(
        { reason: 'UsageReconcilerJob: verify usage_buckets against usage_events ledger' },
        async () => {
          const drifts = await this.bucketRepo.reconcileDrift(now);
          if (drifts.length > 0) {
            this.metrics.recordBillingEvent('quota_drift');
            this.logger.warn(
              { driftCount: drifts.length, sample: drifts.slice(0, 5) },
              'Billing usage bucket drift detected against usage_events ledger',
            );
          }
          return drifts;
        },
      );
    } finally {
      if (this.jobLock) {
        await this.jobLock.release('billing:usage_reconcile', LOCK_OWNER_ID);
      }
    }
  }
}
