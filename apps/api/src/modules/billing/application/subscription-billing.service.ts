import {
  PLATFORM_POLICY,
  type PlatformPolicyPort,
  type PlatformPolicy,
} from '../../../common/config/platform-policy.port';
import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import type {
  BillingInterval,
  CheckoutRequest,
  EntitlementValue,
  InvoiceLineItem,
  PurchaseAddOnRequest,
  ScheduleDowngradeRequest,
  WorkspaceBillingProfile,
} from '@kconnect/shared';
import { AppConfigService } from '../../../common/config/app-config.service';
import { AppError } from '../../../common/errors/app-error.util';
import {
  DOMAIN_EVENTS,
  type EntitlementsChangedEvent,
  type InvoiceEventPayload,
  type SubscriptionLifecycleEvent,
} from '../../../common/events/domain-events.constants';
import { MAIL_PORT, type MailPort } from '../../../common/mail/mail.port';
import { PlatformScope } from '../../../common/tenancy/platform-scope.util';
import { TenantContext } from '../../../common/tenancy/tenant-context.util';
import { USER_REPOSITORY, type UserRepository } from '../../users';
import { WORKSPACE_REPOSITORY, type WorkspaceRepository } from '../../workspaces';
import type { InvoiceEntity, PlanEntity, SubscriptionEntity } from '../domain/billing.entity';
import {
  addBillingInterval,
  buildVietQrUrl,
  computeDunningStepForDate,
  computeGraceEndDate,
  computeRenewalPeriod,
  computeUpgradeProration,
  generatePaymentCode,
} from '../domain/billing-math.util';
import {
  BILLING_CATALOG_REPOSITORY,
  GAUGE_COUNTER_PORT,
  USAGE_BUCKET_REPOSITORY,
  type BillingCatalogRepository,
  type GaugeCounterPort,
  type UsageBucketRepository,
} from '../domain/billing.repository';
import {
  INVOICING_REPOSITORY,
  PLAN_RESOURCE_LOCK_PORT,
  type InvoicingRepository,
  type PlanResourceLockPort,
} from '../domain/invoicing.repository';
import {
  getCalendarMonthPeriod,
  isUnlimited,
  resolveNumericLimit,
  resolvePlanVersionEntitlements,
} from '../domain/plan-validation.util';
import { EntitlementService } from './entitlement.service';

const DAY_MS = 24 * 60 * 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;

export interface InvoicePaymentDetails {
  invoice: ReturnType<typeof presentInvoice>;
  payment_references?: string[];
  sepay_enabled: boolean;
  qr_url: string | null;
  bank_details: {
    bank_code: string;
    account_number: string;
    account_name: string;
    amount: number;
    content: string;
  } | null;
}

export function presentInvoice(inv: InvoiceEntity) {
  return {
    id: inv.id,
    workspace_id: inv.workspaceId,
    number: inv.number,
    kind: inv.kind,
    subscription_id: inv.subscriptionId,
    plan_id: inv.planId,
    price_id: inv.priceId,
    interval: inv.interval,
    add_on_pack_id: inv.addOnPackId,
    add_on_quantity: inv.addOnQuantity,
    period_start: inv.periodStart ? inv.periodStart.toISOString() : null,
    period_end: inv.periodEnd ? inv.periodEnd.toISOString() : null,
    lines: inv.lines,
    subtotal: inv.subtotal,
    discount_total: inv.discountTotal,
    credit_applied: inv.creditApplied,
    tax_total: inv.taxTotal,
    total: inv.total,
    currency: inv.currency,
    amount_paid: inv.amountPaid,
    amount_remaining: inv.amountRemaining,
    overpaid_amount: inv.overpaidAmount,
    status: inv.status,
    payment_code: inv.paymentCode,
    payment_method: inv.paymentMethod,
    due_at: inv.dueAt.toISOString(),
    expires_at: inv.expiresAt.toISOString(),
    paid_at: inv.paidAt ? inv.paidAt.toISOString() : null,
    applied_to_subscription_at: inv.appliedToSubscriptionAt
      ? inv.appliedToSubscriptionAt.toISOString()
      : null,
    is_late_payment: inv.isLatePayment,
    voided_at: inv.voidedAt ? inv.voidedAt.toISOString() : null,
    void_reason: inv.voidReason,
    billing_snapshot: {
      company_name: inv.billingSnapshot.companyName,
      tax_code: inv.billingSnapshot.taxCode,
      address: inv.billingSnapshot.address,
      invoice_email: inv.billingSnapshot.invoiceEmail,
    },
    created_at: inv.createdAt.toISOString(),
    updated_at: inv.updatedAt.toISOString(),
  };
}

export interface BillingLifecycleTickResult {
  expiredInvoices: number;
  renewalInvoicesCreated: number;
  dunningNotified: number;
  movedToPastDue: number;
  autoDowngradedToFree: number;
  scheduledDowngradesApplied: number;
  trialsExpired: number;
}

@Injectable()
export class SubscriptionBillingService {
  private readonly logger = new Logger(SubscriptionBillingService.name);
  private clock: () => Date = () => new Date();

  constructor(
    @Inject(BILLING_CATALOG_REPOSITORY)
    private readonly catalogRepo: BillingCatalogRepository,
    @Inject(INVOICING_REPOSITORY)
    private readonly invoicingRepo: InvoicingRepository,
    @Inject(USAGE_BUCKET_REPOSITORY)
    private readonly bucketRepo: UsageBucketRepository,
    @Inject(GAUGE_COUNTER_PORT)
    private readonly gaugeCounter: GaugeCounterPort,
    @Inject(PLAN_RESOURCE_LOCK_PORT)
    private readonly resourceLock: PlanResourceLockPort,
    @Inject(WORKSPACE_REPOSITORY)
    private readonly workspaceRepo: WorkspaceRepository,
    @Inject(USER_REPOSITORY)
    private readonly userRepo: UserRepository,
    private readonly entitlementService: EntitlementService,
    private readonly config: AppConfigService,
    private readonly events: EventEmitter2,
    @Optional()
    @Inject(MAIL_PORT)
    private readonly mailPort?: MailPort,
    @Optional() @Inject(PLATFORM_POLICY) private readonly platformPolicy?: PlatformPolicyPort,
  ) {}

  setClock(fn: () => Date): void {
    this.clock = fn;
  }

  resetClock(): void {
    this.clock = () => new Date();
  }

  private resolveWorkspaceId(explicit?: string): string {
    return explicit ?? TenantContext.requireWorkspaceId();
  }

  private checkoutEnabled(policy?: PlatformPolicy): boolean {
    return this.config.get('SEPAY_ENABLED') && (policy?.feature_sepay_checkout ?? true);
  }

  private async checkoutPolicy() {
    const policy = await this.platformPolicy?.policy();
    if (!this.checkoutEnabled(policy)) {
      throw new AppError('service_unavailable', 'SePay checkout is temporarily disabled');
    }
    return policy;
  }

  private invoiceTotals(amount: number, balance: number, policy?: PlatformPolicy) {
    const rate = policy?.vat_rate ?? 0;
    const inclusive = policy?.vat_mode !== 'exclusive';
    const taxTotal = Math.round((amount * rate) / (inclusive ? 100 + rate : 100));
    const subtotal = inclusive ? amount - taxTotal : amount;
    const creditApplied = Math.min(Math.max(0, balance), subtotal + taxTotal);
    return { subtotal, taxTotal, creditApplied, totalDue: subtotal + taxTotal - creditApplied };
  }

  private buildPaymentDetails(
    invoice: InvoiceEntity,
    policy?: PlatformPolicy,
  ): InvoicePaymentDetails {
    const sepayEnabled = this.checkoutEnabled(policy);
    const primaryAccount = this.config.get('SEPAY_ACCOUNT_NUMBER').split(',')[0]?.trim() ?? '';
    const bankCode = this.config.get('SEPAY_BANK_CODE');
    const accountName = policy?.receiving_account_name ?? this.config.get('SEPAY_ACCOUNT_NAME');
    const amountDue = invoice.amountRemaining;

    const qrUrl =
      sepayEnabled && amountDue > 0 && invoice.status === 'open'
        ? buildVietQrUrl({
            baseUrl: this.config.get('SEPAY_QR_BASE_URL'),
            accountNumber: primaryAccount,
            bankCode,
            amount: amountDue,
            paymentCode: invoice.paymentCode,
            template: 'compact',
          })
        : null;

    return {
      invoice: presentInvoice(invoice),
      sepay_enabled: sepayEnabled,
      qr_url: qrUrl,
      bank_details: sepayEnabled
        ? {
            bank_code: bankCode,
            account_number: primaryAccount,
            account_name: accountName,
            amount: amountDue,
            content: invoice.paymentCode,
          }
        : null,
    };
  }

  async getCurrentSubscriptionSummary(workspaceIdInput?: string) {
    const workspaceId = this.resolveWorkspaceId(workspaceIdInput);
    await this.entitlementService.ensureFreeSubscriptionForWorkspace(workspaceId);

    const [workspace, sub] = await Promise.all([
      this.workspaceRepo.findWorkspaceById(workspaceId),
      this.catalogRepo.findSubscriptionByWorkspaceId(workspaceId),
    ]);
    if (!workspace || !sub) {
      throw new AppError('workspace_not_found', 'Workspace subscription not found');
    }

    const [plan, pendingPlan] = await Promise.all([
      this.catalogRepo.findPlanById(sub.planId),
      sub.pendingChange ? this.catalogRepo.findPlanById(sub.pendingChange.planId) : null,
    ]);

    return {
      subscription: {
        id: sub.id,
        workspace_id: sub.workspaceId,
        plan_id: sub.planId,
        plan_code: plan?.code ?? 'free',
        plan_name: plan?.name ?? 'Free',
        plan_version: sub.planVersion,
        is_default_plan: plan?.isDefaultPlan ?? true,
        interval: sub.interval,
        status: sub.status,
        current_period_start: sub.currentPeriodStart.toISOString(),
        current_period_end: sub.currentPeriodEnd ? sub.currentPeriodEnd.toISOString() : null,
        trial_ends_at: sub.trialEndsAt ? sub.trialEndsAt.toISOString() : null,
        trial_used: sub.trialUsed,
        cancel_at_period_end: sub.cancelAtPeriodEnd,
        cancelled_at: sub.cancelledAt ? sub.cancelledAt.toISOString() : null,
        grace_ends_at: sub.graceEndsAt ? sub.graceEndsAt.toISOString() : null,
        dunning_step: sub.dunningStep,
        pending_change: sub.pendingChange
          ? {
              plan_id: sub.pendingChange.planId,
              plan_code: pendingPlan?.code ?? null,
              plan_name: pendingPlan?.name ?? null,
              interval: sub.pendingChange.interval,
              effective_at: sub.pendingChange.effectiveAt.toISOString(),
            }
          : null,
      },
      credit_balance: workspace.creditBalance,
      billing_profile: workspace.billingProfile,
      sepay_enabled: this.checkoutEnabled(await this.platformPolicy?.policy()),
    };
  }

  /**
   * Starts a one-time paid plan trial (default 14 days, no payment required) per docs/18 §4.
   */
  async startTrial(workspaceIdInput: string | undefined, planCode: string, actorUserId: string) {
    const workspaceId = this.resolveWorkspaceId(workspaceIdInput);
    await this.entitlementService.ensureFreeSubscriptionForWorkspace(workspaceId);

    const policy = await this.platformPolicy?.policy();
    if (policy?.trial_plan_code && policy.trial_plan_code !== planCode) {
      throw new AppError('validation_failed', 'Trial is unavailable for the selected plan');
    }
    const [sub, targetPlan] = await Promise.all([
      this.catalogRepo.findSubscriptionByWorkspaceId(workspaceId),
      this.catalogRepo.findPlanByCode(planCode),
    ]);
    if (!sub) {
      throw new AppError('not_found', 'Subscription not found');
    }
    if (!targetPlan || targetPlan.status !== 'active' || targetPlan.isDefaultPlan) {
      throw new AppError('validation_failed', 'Trial is only available for active paid plans');
    }
    if (sub.trialUsed) {
      throw new AppError(
        'business_rule_violated',
        'This workspace has already used its free trial',
      );
    }

    const currentPlan = await this.catalogRepo.findPlanById(sub.planId);
    if (currentPlan && !currentPlan.isDefaultPlan) {
      throw new AppError(
        'business_rule_violated',
        'Trials can only be started from the default Free plan',
      );
    }

    const now = this.clock();
    const trialDays = policy?.trial_days ?? (targetPlan.trialDays > 0 ? targetPlan.trialDays : 14);
    const trialEndsAt = new Date(now.getTime() + trialDays * DAY_MS);

    const updated = await this.catalogRepo.updateSubscription(sub.id, {
      planId: targetPlan.id,
      planVersion: targetPlan.planVersion,
      priceId: null,
      interval: 'month',
      status: 'trialing',
      currentPeriodStart: now,
      currentPeriodEnd: trialEndsAt,
      trialEndsAt,
      trialUsed: true,
    });

    await this.workspaceRepo.syncSubscription(workspaceId, {
      status: 'trialing',
      planId: targetPlan.id,
      subscriptionId: sub.id,
    });

    await this.provisionPlanBucketsForPeriod(
      workspaceId,
      targetPlan,
      targetPlan.planVersion,
      now,
      trialEndsAt,
    );

    await this.catalogRepo.recordSubscriptionEvent({
      workspaceId,
      subscriptionId: sub.id,
      type: 'trial_started',
      actorUserId,
      metadata: {
        plan_code: targetPlan.code,
        trial_days: trialDays,
        trial_ends_at: trialEndsAt.toISOString(),
      },
    });

    this.events.emit(DOMAIN_EVENTS.SUBSCRIPTION_TRIAL_STARTED, {
      workspaceId,
      subscriptionId: sub.id,
      planId: targetPlan.id,
      planCode: targetPlan.code,
      status: 'trialing',
    } satisfies SubscriptionLifecycleEvent);

    this.emitEntitlementsChanged(workspaceId, 'trial_started');
    return {
      subscription_id: updated?.id ?? sub.id,
      plan_code: targetPlan.code,
      status: 'trialing' as const,
      trial_ends_at: trialEndsAt.toISOString(),
    };
  }

  /**
   * Creates a checkout or upgrade proration invoice with SePay VietQR payment details (T6.7.3).
   * Automatically applies `workspaces.credit_balance` before QR generation.
   */
  async checkout(
    workspaceIdInput: string | undefined,
    input: CheckoutRequest,
    actorUserId: string,
  ): Promise<InvoicePaymentDetails> {
    const policy = await this.checkoutPolicy();
    const workspaceId = this.resolveWorkspaceId(workspaceIdInput);
    await this.entitlementService.ensureFreeSubscriptionForWorkspace(workspaceId);

    const [workspace, sub, targetPlan] = await Promise.all([
      this.workspaceRepo.findWorkspaceById(workspaceId),
      this.catalogRepo.findSubscriptionByWorkspaceId(workspaceId),
      this.catalogRepo.findPlanByCode(input.plan_code),
    ]);

    if (!workspace || !sub) {
      throw new AppError('workspace_not_found', 'Workspace not found');
    }
    if (!targetPlan || targetPlan.status !== 'active' || targetPlan.visibility !== 'public') {
      throw new AppError('not_found', `Active public plan '${input.plan_code}' not found`);
    }
    if (targetPlan.isDefaultPlan) {
      throw new AppError(
        'business_rule_violated',
        'Use the scheduled downgrade endpoint to move back to the Free plan',
      );
    }

    const targetPrice = await this.catalogRepo.findActivePrice(targetPlan.id, input.interval);
    if (!targetPrice) {
      throw new AppError(
        'business_rule_violated',
        `No active ${input.interval}ly price configured for plan '${targetPlan.code}'`,
      );
    }

    const now = this.clock();
    const currentPlan = await this.catalogRepo.findPlanById(sub.planId);
    const currentPrice = sub.priceId ? await this.catalogRepo.findPlanPriceById(sub.priceId) : null;

    const isActivePaidUpgrade =
      Boolean(currentPlan && !currentPlan.isDefaultPlan) &&
      sub.status === 'active' &&
      sub.currentPeriodEnd !== null &&
      sub.currentPeriodEnd.getTime() > now.getTime() &&
      (targetPlan.id !== sub.planId || (sub.interval === 'month' && input.interval === 'year'));

    let kind: 'subscription' | 'upgrade' = 'subscription';
    let periodStart: Date;
    let periodEnd: Date;
    let amount = targetPrice.amount;
    let discountTotal = 0;
    const lines: InvoiceLineItem[] = [];

    if (isActivePaidUpgrade && currentPrice && sub.currentPeriodEnd) {
      const proration = computeUpgradeProration({
        oldPriceAmount: currentPrice.amount,
        newPriceAmount: targetPrice.amount,
        periodStart: sub.currentPeriodStart,
        periodEnd: sub.currentPeriodEnd,
        now,
      });
      kind = 'upgrade';
      periodStart = now;
      periodEnd = addBillingInterval(now, input.interval);
      amount = proration.amountDueVnd;
      discountTotal = proration.creditVnd;
      lines.push({
        description: `Upgrade to ${targetPlan.name} (${input.interval})`,
        quantity: 1,
        unit_amount: proration.chargeVnd,
        amount: proration.chargeVnd,
        ref_type: 'plan_price',
        ref_id: targetPrice.id,
      });
      if (proration.creditVnd > 0) {
        lines.push({
          description: `Prorated credit for unused time on ${currentPlan?.name ?? 'previous plan'}`,
          quantity: 1,
          unit_amount: -proration.creditVnd,
          amount: -proration.creditVnd,
          ref_type: 'proration_credit',
          ref_id: sub.id,
        });
      }
    } else {
      // Renewal / first purchase: extends from max(now, currentPeriodEnd) when renewing same plan
      const isRenewalSamePlan =
        currentPlan && !currentPlan.isDefaultPlan && targetPlan.id === sub.planId;
      const renewal = isRenewalSamePlan
        ? computeRenewalPeriod(sub.currentPeriodEnd, input.interval, now)
        : { periodStart: now, periodEnd: addBillingInterval(now, input.interval) };
      periodStart = renewal.periodStart;
      periodEnd = renewal.periodEnd;
      lines.push({
        description: `${targetPlan.name} plan (${input.interval === 'year' ? 'Annual' : 'Monthly'})`,
        quantity: 1,
        unit_amount: targetPrice.amount,
        amount: targetPrice.amount,
        ref_type: 'plan_price',
        ref_id: targetPrice.id,
      });
    }

    // Automatically apply workspace credit_balance before QR generation (docs/19 §4)
    const { subtotal, taxTotal, creditApplied, totalDue } = this.invoiceTotals(
      amount,
      workspace.creditBalance,
      policy,
    );
    if (creditApplied > 0) {
      await this.workspaceRepo.adjustCreditBalance(workspaceId, -creditApplied);
      lines.push({
        description: 'Workspace credit balance applied',
        quantity: 1,
        unit_amount: -creditApplied,
        amount: -creditApplied,
        ref_type: 'credit_balance',
        ref_id: workspaceId,
      });
    }

    const expiryHours = this.config.get('INVOICE_EXPIRY_HOURS');
    const expiresAt = new Date(now.getTime() + expiryHours * HOUR_MS);
    const paymentCode = generatePaymentCode(this.config.get('PAYMENT_CODE_PREFIX'));

    const invoice = await this.invoicingRepo.createInvoice({
      workspaceId,
      kind,
      subscriptionId: sub.id,
      planId: targetPlan.id,
      priceId: targetPrice.id,
      interval: input.interval,
      periodStart,
      periodEnd,
      lines,
      subtotal,
      discountTotal,
      creditApplied,
      taxTotal,
      total: totalDue,
      status: totalDue === 0 ? 'paid' : 'open',
      paymentCode,
      paymentMethod: totalDue === 0 ? 'credit' : 'sepay_bank_transfer',
      dueAt: expiresAt,
      expiresAt,
      paidAt: totalDue === 0 ? now : null,
      billingSnapshot: {
        companyName: workspace.billingProfile.company_name ?? null,
        taxCode: workspace.billingProfile.tax_code ?? null,
        address: workspace.billingProfile.address ?? null,
        invoiceEmail: workspace.billingProfile.invoice_email ?? null,
      },
      createdBy: actorUserId,
    });

    await this.catalogRepo.updateSubscription(sub.id, { lastInvoiceId: invoice.id });

    this.events.emit(DOMAIN_EVENTS.INVOICE_CREATED, {
      workspaceId,
      invoiceId: invoice.id,
      invoiceNumber: invoice.number,
      amount: invoice.total,
      status: invoice.status,
    } satisfies InvoiceEventPayload);

    // If covered 100% by credit balance / proration, apply subscription immediately
    if (invoice.status === 'paid') {
      await this.invoicingRepo.createPayment({
        workspaceId,
        invoiceId: invoice.id,
        transactionId: null,
        amount: creditApplied,
        direction: 'in',
        method: 'credit',
        paidAt: now,
        recordedBy: actorUserId,
        note: 'Settled via workspace credit balance',
      });
      await this.applySubscriptionPayment(invoice.id);
    }

    const freshInvoice = (await this.invoicingRepo.findInvoiceById(invoice.id)) ?? invoice;
    return this.buildPaymentDetails(freshInvoice, policy);
  }

  /**
   * Creates an invoice for purchasing a metered add-on top-up pack (e.g. +1,000 tickets).
   */
  async checkoutAddOnPack(
    workspaceIdInput: string | undefined,
    input: PurchaseAddOnRequest,
    actorUserId: string,
  ): Promise<InvoicePaymentDetails> {
    const policy = await this.checkoutPolicy();
    const workspaceId = this.resolveWorkspaceId(workspaceIdInput);
    await this.entitlementService.ensureFreeSubscriptionForWorkspace(workspaceId);

    const [workspace, sub, pack] = await Promise.all([
      this.workspaceRepo.findWorkspaceById(workspaceId),
      this.catalogRepo.findSubscriptionByWorkspaceId(workspaceId),
      this.catalogRepo.findAddOnPackByCode(input.add_on_code),
    ]);
    if (!workspace || !sub) {
      throw new AppError('workspace_not_found', 'Workspace not found');
    }
    if (!pack || !pack.isActive) {
      throw new AppError('not_found', `Active add-on pack '${input.add_on_code}' not found`);
    }

    const now = this.clock();
    const amount = pack.priceAmount * input.quantity;
    const { subtotal, taxTotal, creditApplied, totalDue } = this.invoiceTotals(
      amount,
      workspace.creditBalance,
      policy,
    );
    if (creditApplied > 0) {
      await this.workspaceRepo.adjustCreditBalance(workspaceId, -creditApplied);
    }

    const expiryHours = this.config.get('INVOICE_EXPIRY_HOURS');
    const expiresAt = new Date(now.getTime() + expiryHours * HOUR_MS);
    const paymentCode = generatePaymentCode(this.config.get('PAYMENT_CODE_PREFIX'));

    const invoice = await this.invoicingRepo.createInvoice({
      workspaceId,
      kind: 'addon',
      subscriptionId: sub.id,
      planId: sub.planId,
      priceId: null,
      interval: null,
      addOnPackId: pack.id,
      addOnQuantity: input.quantity,
      periodStart: now,
      periodEnd: new Date(now.getTime() + pack.validityDays * DAY_MS),
      lines: [
        {
          description: `${pack.name} x${input.quantity} (+${pack.quantity * input.quantity} ${pack.bucketKey})`,
          quantity: input.quantity,
          unit_amount: pack.priceAmount,
          amount,
          ref_type: 'add_on_pack',
          ref_id: pack.id,
        },
      ],
      subtotal,
      taxTotal,
      creditApplied,
      total: totalDue,
      status: totalDue === 0 ? 'paid' : 'open',
      paymentCode,
      paymentMethod: totalDue === 0 ? 'credit' : 'sepay_bank_transfer',
      dueAt: expiresAt,
      expiresAt,
      paidAt: totalDue === 0 ? now : null,
      billingSnapshot: {
        companyName: workspace.billingProfile.company_name ?? null,
        taxCode: workspace.billingProfile.tax_code ?? null,
        address: workspace.billingProfile.address ?? null,
        invoiceEmail: workspace.billingProfile.invoice_email ?? null,
      },
      createdBy: actorUserId,
    });

    if (invoice.status === 'paid') {
      await this.applySubscriptionPayment(invoice.id);
    }

    const fresh = (await this.invoicingRepo.findInvoiceById(invoice.id)) ?? invoice;
    return this.buildPaymentDetails(fresh, policy);
  }

  /**
   * Schedules a downgrade to period end after pre-checking live gauges against the target plan (T6.7.4).
   * Returns 422 `business_rule_violated` with explicit `blockers` list if usage exceeds target limits.
   */
  async scheduleDowngrade(
    workspaceIdInput: string | undefined,
    input: ScheduleDowngradeRequest,
    actorUserId: string,
  ) {
    const workspaceId = this.resolveWorkspaceId(workspaceIdInput);
    const [sub, targetPlan, features] = await Promise.all([
      this.catalogRepo.findSubscriptionByWorkspaceId(workspaceId),
      this.catalogRepo.findPlanByCode(input.plan_code),
      this.catalogRepo.listFeatures(),
    ]);
    if (!sub) {
      throw new AppError('not_found', 'Subscription not found');
    }
    if (!targetPlan || targetPlan.status !== 'active') {
      throw new AppError('not_found', `Active plan '${input.plan_code}' not found`);
    }

    const gaugeFeatures = features.filter((f) => f.type === 'gauge');
    const currentCounts = await this.gaugeCounter.measureAllGauges(
      workspaceId,
      gaugeFeatures.map((f) => f.key),
    );

    const blockers: Array<{ feature: string; current: number; target_limit: number }> = [];
    for (const feature of gaugeFeatures) {
      const targetVal = targetPlan.entitlements[feature.key];
      if (!isUnlimited(targetVal)) {
        const limit = resolveNumericLimit(targetVal);
        const current = currentCounts[feature.key] ?? 0;
        if (current > limit) {
          blockers.push({ feature: feature.key, current, target_limit: limit });
        }
      }
    }

    if (blockers.length > 0) {
      throw new AppError(
        'business_rule_violated',
        `Current usage exceeds target plan '${targetPlan.name}' limits; reduce usage before downgrading`,
        {
          target_plan: targetPlan.code,
          blockers,
        },
      );
    }

    const targetPrice = targetPlan.isDefaultPlan
      ? null
      : await this.catalogRepo.findActivePrice(targetPlan.id, input.interval);

    const now = this.clock();
    const effectiveAt = sub.currentPeriodEnd ?? now;

    await this.catalogRepo.updateSubscription(sub.id, {
      pendingChange: {
        planId: targetPlan.id,
        priceId: targetPrice?.id ?? null,
        interval: input.interval,
        effectiveAt,
      },
    });

    await this.catalogRepo.recordSubscriptionEvent({
      workspaceId,
      subscriptionId: sub.id,
      type: 'downgrade_scheduled',
      actorUserId,
      metadata: {
        target_plan_code: targetPlan.code,
        target_interval: input.interval,
        effective_at: effectiveAt.toISOString(),
      },
    });

    this.events.emit(DOMAIN_EVENTS.SUBSCRIPTION_DOWNGRADE_SCHEDULED, {
      workspaceId,
      subscriptionId: sub.id,
      planId: targetPlan.id,
      planCode: targetPlan.code,
      status: sub.status,
    } satisfies SubscriptionLifecycleEvent);

    return {
      scheduled: true,
      target_plan_code: targetPlan.code,
      interval: input.interval,
      effective_at: effectiveAt.toISOString(),
    };
  }

  async cancelAtPeriodEnd(workspaceIdInput: string | undefined, actorUserId: string) {
    const workspaceId = this.resolveWorkspaceId(workspaceIdInput);
    const sub = await this.catalogRepo.findSubscriptionByWorkspaceId(workspaceId);
    if (!sub) {
      throw new AppError('not_found', 'Subscription not found');
    }

    const now = this.clock();
    await this.catalogRepo.updateSubscription(sub.id, {
      cancelAtPeriodEnd: true,
      cancelledAt: now,
    });

    await this.catalogRepo.recordSubscriptionEvent({
      workspaceId,
      subscriptionId: sub.id,
      type: 'cancel_scheduled',
      actorUserId,
      metadata: { effective_at: sub.currentPeriodEnd?.toISOString() ?? now.toISOString() },
    });

    this.events.emit(DOMAIN_EVENTS.SUBSCRIPTION_CANCEL_SCHEDULED, {
      workspaceId,
      subscriptionId: sub.id,
      planId: sub.planId,
      planCode: '',
      status: sub.status,
    } satisfies SubscriptionLifecycleEvent);

    return {
      cancel_at_period_end: true,
      effective_at: (sub.currentPeriodEnd ?? now).toISOString(),
    };
  }

  async resubscribe(workspaceIdInput: string | undefined, actorUserId: string) {
    const workspaceId = this.resolveWorkspaceId(workspaceIdInput);
    const sub = await this.catalogRepo.findSubscriptionByWorkspaceId(workspaceId);
    if (!sub) {
      throw new AppError('not_found', 'Subscription not found');
    }

    await this.catalogRepo.updateSubscription(sub.id, {
      cancelAtPeriodEnd: false,
      cancelledAt: null,
      pendingChange: null,
    });

    await this.catalogRepo.recordSubscriptionEvent({
      workspaceId,
      subscriptionId: sub.id,
      type: 'reactivated',
      actorUserId,
    });

    return { cancel_at_period_end: false };
  }

  async updateBillingProfile(
    workspaceIdInput: string | undefined,
    profile: WorkspaceBillingProfile,
  ) {
    const workspaceId = this.resolveWorkspaceId(workspaceIdInput);
    const updated = await this.workspaceRepo.updateWorkspace(workspaceId, {
      billingProfile: profile,
    });
    if (!updated) {
      throw new AppError('workspace_not_found', 'Workspace not found');
    }
    return updated.billingProfile;
  }

  async listWorkspaceInvoices(workspaceIdInput?: string) {
    const workspaceId = this.resolveWorkspaceId(workspaceIdInput);
    const invoices = await this.invoicingRepo.listInvoicesByWorkspace(workspaceId);
    return invoices.map(presentInvoice);
  }

  async getWorkspaceInvoiceDetails(workspaceIdInput: string | undefined, invoiceId: string) {
    const workspaceId = this.resolveWorkspaceId(workspaceIdInput);
    const invoice = await this.invoicingRepo.findInvoiceByWorkspaceAndId(workspaceId, invoiceId);
    if (!invoice) {
      throw new AppError('not_found', 'Invoice not found');
    }
    const details = this.buildPaymentDetails(invoice, await this.platformPolicy?.policy());
    if (invoice.status !== 'paid') return details;

    const payments = await this.invoicingRepo.listPaymentsByInvoice(invoice.id);
    const references = await Promise.all(
      payments.map(async (payment) => {
        if (payment.workspaceId !== workspaceId || !payment.transactionId) return null;
        const transaction = await this.invoicingRepo.findTransactionById(payment.transactionId);
        if (transaction?.workspaceId !== workspaceId || transaction.invoiceId !== invoice.id) {
          return null;
        }
        return transaction.referenceCode?.trim() || String(transaction.sepayId);
      }),
    );
    details.payment_references = references.filter((value): value is string => value !== null);
    return details;
  }

  async getWorkspaceInvoiceStatus(workspaceIdInput: string | undefined, invoiceId: string) {
    const workspaceId = this.resolveWorkspaceId(workspaceIdInput);
    const invoice = await this.invoicingRepo.findInvoiceByWorkspaceAndId(workspaceId, invoiceId);
    if (!invoice) {
      throw new AppError('not_found', 'Invoice not found');
    }
    return {
      id: invoice.id,
      number: invoice.number,
      status: invoice.status,
      total: invoice.total,
      amount_paid: invoice.amountPaid,
      amount_remaining: invoice.amountRemaining,
      paid_at: invoice.paidAt ? invoice.paidAt.toISOString() : null,
      expires_at: invoice.expiresAt.toISOString(),
    };
  }

  /**
   * Idempotent `ApplySubscriptionPaymentUseCase` (T6.8.5, docs/19 §5.2 step 7).
   * Safe to invoke from both webhook handler and PaymentReconcileJob (atomic claim on `applied_to_subscription_at`).
   */
  async applySubscriptionPayment(invoiceId: string): Promise<{ applied: boolean }> {
    const now = this.clock();
    const claimed = await this.invoicingRepo.claimPaidInvoiceForSubscriptionApplication(
      invoiceId,
      now,
    );
    if (!claimed) {
      return { applied: false };
    }

    const workspaceId = claimed.workspaceId;

    if (claimed.kind === 'addon' && claimed.addOnPackId) {
      const pack = await this.catalogRepo.findAddOnPackById(claimed.addOnPackId);
      if (pack) {
        const totalUnits = pack.quantity * (claimed.addOnQuantity ?? 1);
        const expiresAt = new Date(now.getTime() + pack.validityDays * DAY_MS);
        await this.bucketRepo.createGrantBucket({
          workspaceId,
          bucketKey: pack.bucketKey,
          source: 'addon',
          sourceRef: claimed.id,
          granted: totalUnits,
          expiresAt,
        });
        if (claimed.subscriptionId) {
          await this.catalogRepo.recordSubscriptionEvent({
            workspaceId,
            subscriptionId: claimed.subscriptionId,
            type: 'bucket_granted',
            metadata: {
              invoice_id: claimed.id,
              add_on_code: pack.code,
              bucket_key: pack.bucketKey,
              quantity: totalUnits,
              expires_at: expiresAt.toISOString(),
            },
          });
        }
        this.emitEntitlementsChanged(workspaceId, 'addon_purchased');
      }
      return { applied: true };
    }

    if (!claimed.planId) {
      return { applied: true };
    }

    await this.entitlementService.ensureFreeSubscriptionForWorkspace(workspaceId);
    const [sub, targetPlan] = await Promise.all([
      this.catalogRepo.findSubscriptionByWorkspaceId(workspaceId),
      this.catalogRepo.findPlanById(claimed.planId),
    ]);
    if (!sub || !targetPlan) {
      return { applied: true };
    }

    const interval: BillingInterval = claimed.interval ?? sub.interval ?? 'month';
    const isUpgrade = claimed.kind === 'upgrade' || targetPlan.id !== sub.planId;
    const period = isUpgrade
      ? { periodStart: now, periodEnd: addBillingInterval(now, interval) }
      : computeRenewalPeriod(sub.currentPeriodEnd, interval, now);

    await this.catalogRepo.updateSubscription(sub.id, {
      planId: targetPlan.id,
      planVersion: targetPlan.planVersion,
      priceId: claimed.priceId ?? sub.priceId,
      interval,
      status: 'active',
      currentPeriodStart: period.periodStart,
      currentPeriodEnd: period.periodEnd,
      trialEndsAt: null,
      cancelAtPeriodEnd: false,
      cancelledAt: null,
      pendingChange: null,
      graceEndsAt: null,
      dunningStep: 0,
      lastInvoiceId: claimed.id,
    });

    await this.workspaceRepo.syncSubscription(workspaceId, {
      status: 'active',
      planId: targetPlan.id,
      subscriptionId: sub.id,
    });

    // Automatically restore any previously locked-by-plan resources on upgrade/reactivation (T6.7.6)
    const restored = await this.resourceLock.restoreLockedResources(workspaceId);

    // Provision fresh plan buckets for the new billing period
    await this.provisionPlanBucketsForPeriod(
      workspaceId,
      targetPlan,
      targetPlan.planVersion,
      period.periodStart,
      period.periodEnd,
    );

    const eventType = isUpgrade
      ? 'upgraded'
      : sub.status === 'past_due'
        ? 'reactivated'
        : 'renewed';
    await this.catalogRepo.recordSubscriptionEvent({
      workspaceId,
      subscriptionId: sub.id,
      type: eventType,
      metadata: {
        invoice_id: claimed.id,
        plan_code: targetPlan.code,
        period_start: period.periodStart.toISOString(),
        period_end: period.periodEnd.toISOString(),
        restored_resources: restored,
      },
    });

    const domainEventName =
      eventType === 'upgraded'
        ? DOMAIN_EVENTS.SUBSCRIPTION_UPGRADED
        : eventType === 'reactivated'
          ? DOMAIN_EVENTS.SUBSCRIPTION_ACTIVATED
          : DOMAIN_EVENTS.SUBSCRIPTION_RENEWED;

    this.events.emit(domainEventName, {
      workspaceId,
      subscriptionId: sub.id,
      planId: targetPlan.id,
      planCode: targetPlan.code,
      status: 'active',
    } satisfies SubscriptionLifecycleEvent);

    this.emitEntitlementsChanged(workspaceId, `invoice_paid:${eventType}`);
    return { applied: true };
  }

  /**
   * Executes renewal invoicing (D-7), scheduled downgrades/cancellations, dunning notifications,
   * past_due transitions, trial expirations, and auto-downgrade-to-Free after grace (T6.7.5, T6.7.6).
   */
  async runBillingLifecycleTick(now: Date = this.clock()): Promise<BillingLifecycleTickResult> {
    return PlatformScope.run(
      { reason: 'BillingLifecycleJob: renewal invoicing, dunning and auto-downgrade-to-Free' },
      async () => {
        const result: BillingLifecycleTickResult = {
          expiredInvoices: 0,
          renewalInvoicesCreated: 0,
          dunningNotified: 0,
          movedToPastDue: 0,
          autoDowngradedToFree: 0,
          scheduledDowngradesApplied: 0,
          trialsExpired: 0,
        };

        result.expiredInvoices = await this.invoicingRepo.expireOverdueOpenInvoices(now);

        const [subscriptions, defaultPlan, allPlans] = await Promise.all([
          this.catalogRepo.listSubscriptions(),
          this.catalogRepo.findDefaultPlan(),
          this.catalogRepo.listPlans(),
        ]);

        if (!defaultPlan) {
          return result;
        }

        const planById = new Map(allPlans.map((p) => [p.id, p]));
        const policy = await this.platformPolicy?.policy();
        const renewalLeadDays =
          policy?.renewal_lead_days ?? this.config.get('BILLING_RENEWAL_LEAD_DAYS');
        const graceDays = policy?.grace_days ?? this.config.get('BILLING_GRACE_DAYS');

        for (const sub of subscriptions) {
          const currentPlan = planById.get(sub.planId);
          if (!currentPlan || currentPlan.isDefaultPlan || sub.status === 'suspended') {
            continue;
          }

          // 1. Trial expiration -> return to Free with lock-not-delete
          if (
            sub.status === 'trialing' &&
            sub.trialEndsAt &&
            sub.trialEndsAt.getTime() <= now.getTime()
          ) {
            await this.downgradeSubscriptionToFree(sub, defaultPlan, now, 'trial_expired');
            result.trialsExpired += 1;
            continue;
          }

          if (!sub.currentPeriodEnd) {
            continue;
          }

          const periodEnd = sub.currentPeriodEnd;

          // 2. Period ended with cancel_at_period_end -> downgrade to Free
          if (sub.cancelAtPeriodEnd && periodEnd.getTime() <= now.getTime()) {
            await this.downgradeSubscriptionToFree(sub, defaultPlan, now, 'cancelled');
            result.autoDowngradedToFree += 1;
            continue;
          }

          // 3. Period ended with scheduled downgrade (`pending_change`)
          if (sub.pendingChange && sub.pendingChange.effectiveAt.getTime() <= now.getTime()) {
            const targetPlan = planById.get(sub.pendingChange.planId) ?? defaultPlan;
            if (targetPlan.isDefaultPlan) {
              await this.downgradeSubscriptionToFree(sub, defaultPlan, now, 'scheduled_downgrade');
            } else {
              const nextEnd = addBillingInterval(periodEnd, sub.pendingChange.interval);
              await this.catalogRepo.updateSubscription(sub.id, {
                planId: targetPlan.id,
                planVersion: targetPlan.planVersion,
                priceId: sub.pendingChange.priceId,
                interval: sub.pendingChange.interval,
                currentPeriodStart: periodEnd,
                currentPeriodEnd: nextEnd,
                pendingChange: null,
              });
              await this.resourceLock.lockOverLimitResources(
                sub.workspaceId,
                targetPlan.entitlements,
              );
              await this.provisionPlanBucketsForPeriod(
                sub.workspaceId,
                targetPlan,
                targetPlan.planVersion,
                periodEnd,
                nextEnd,
              );
              this.emitEntitlementsChanged(sub.workspaceId, 'scheduled_downgrade_applied');
            }
            result.scheduledDowngradesApplied += 1;
            continue;
          }

          // 4. Renewal invoice lead window (default 7 days before currentPeriodEnd)
          const leadThreshold = new Date(periodEnd.getTime() - renewalLeadDays * DAY_MS);
          if (
            sub.status === 'active' &&
            !sub.cancelAtPeriodEnd &&
            now.getTime() >= leadThreshold.getTime() &&
            now.getTime() < periodEnd.getTime()
          ) {
            const existingRenewal = await this.invoicingRepo.findOpenRenewalInvoice(
              sub.workspaceId,
              periodEnd,
            );
            if (!existingRenewal) {
              const created = await this.createRenewalInvoice(sub, currentPlan, periodEnd, now);
              if (created) {
                result.renewalInvoicesCreated += 1;
              }
            }
          }

          // 5. Active -> past_due when period_end has elapsed without payment
          if (sub.status === 'active' && periodEnd.getTime() <= now.getTime()) {
            const graceEndsAt = computeGraceEndDate(periodEnd, graceDays);
            await this.catalogRepo.updateSubscription(sub.id, {
              status: 'past_due',
              graceEndsAt,
            });
            await this.workspaceRepo.syncSubscription(sub.workspaceId, { status: 'past_due' });
            this.emitEntitlementsChanged(sub.workspaceId, 'past_due');
            await this.catalogRepo.recordSubscriptionEvent({
              workspaceId: sub.workspaceId,
              subscriptionId: sub.id,
              type: 'past_due',
              metadata: { grace_ends_at: graceEndsAt.toISOString() },
            });
            this.events.emit(DOMAIN_EVENTS.SUBSCRIPTION_PAST_DUE, {
              workspaceId: sub.workspaceId,
              subscriptionId: sub.id,
              planId: currentPlan.id,
              planCode: currentPlan.code,
              status: 'past_due',
            } satisfies SubscriptionLifecycleEvent);
            result.movedToPastDue += 1;
            sub.status = 'past_due';
            sub.graceEndsAt = graceEndsAt;
          }

          // 6. Dunning notifications (D-7, D-3, D-1, D+1, D+3, D+7)
          if (!sub.dunningPaused && !sub.cancelAtPeriodEnd) {
            const targetStep = computeDunningStepForDate(periodEnd, now);
            if (targetStep > sub.dunningStep) {
              await this.catalogRepo.updateSubscription(sub.id, { dunningStep: targetStep });
              await this.sendDunningEmail(sub.workspaceId, currentPlan.name, periodEnd, targetStep);
              result.dunningNotified += 1;
            }
          }

          // 7. Past grace_ends_at -> Auto-downgrade to Free (lock-not-delete, docs/17 §5 & 18 §4)
          if (
            sub.status === 'past_due' &&
            sub.graceEndsAt &&
            sub.graceEndsAt.getTime() <= now.getTime()
          ) {
            await this.downgradeSubscriptionToFree(sub, defaultPlan, now, 'grace_expired');
            result.autoDowngradedToFree += 1;
          }
        }

        return result;
      },
    );
  }

  async downgradeSubscriptionToFree(
    sub: SubscriptionEntity,
    defaultPlan: PlanEntity,
    now: Date,
    reason: string,
  ): Promise<void> {
    await this.catalogRepo.updateSubscription(sub.id, {
      planId: defaultPlan.id,
      planVersion: defaultPlan.planVersion,
      priceId: null,
      interval: 'month',
      status: 'active',
      currentPeriodStart: now,
      currentPeriodEnd: null,
      trialEndsAt: null,
      cancelAtPeriodEnd: false,
      pendingChange: null,
      graceEndsAt: null,
      dunningStep: 0,
    });

    await this.workspaceRepo.syncSubscription(sub.workspaceId, {
      status: 'active',
      planId: defaultPlan.id,
      subscriptionId: sub.id,
    });

    // Lock-not-delete over-limit resources (T6.7.6)
    const lockSummary = await this.resourceLock.lockOverLimitResources(
      sub.workspaceId,
      defaultPlan.entitlements,
    );

    const monthPeriod = getCalendarMonthPeriod(now);
    await this.provisionPlanBucketsForPeriod(
      sub.workspaceId,
      defaultPlan,
      defaultPlan.planVersion,
      monthPeriod.periodStart,
      monthPeriod.periodEnd,
    );

    const eventType = reason === 'cancelled' ? 'cancelled' : 'downgraded_to_free';
    await this.catalogRepo.recordSubscriptionEvent({
      workspaceId: sub.workspaceId,
      subscriptionId: sub.id,
      type: eventType,
      reason,
      metadata: { locked_resources: lockSummary },
    });

    this.events.emit(DOMAIN_EVENTS.SUBSCRIPTION_CANCELLED, {
      workspaceId: sub.workspaceId,
      subscriptionId: sub.id,
      planId: defaultPlan.id,
      planCode: defaultPlan.code,
      status: 'active',
      reason,
    } satisfies SubscriptionLifecycleEvent);

    this.emitEntitlementsChanged(sub.workspaceId, reason);
  }

  private async createRenewalInvoice(
    sub: SubscriptionEntity,
    plan: PlanEntity,
    periodStart: Date,
    now: Date,
  ): Promise<InvoiceEntity | null> {
    const price =
      (sub.priceId ? await this.catalogRepo.findPlanPriceById(sub.priceId) : null) ??
      (await this.catalogRepo.findActivePrice(plan.id, sub.interval));
    if (!price) {
      return null;
    }

    const workspace = await this.workspaceRepo.findWorkspaceById(sub.workspaceId);
    if (!workspace) {
      return null;
    }

    const periodEnd = addBillingInterval(periodStart, sub.interval);
    const policy = await this.platformPolicy?.policy();
    const { subtotal, taxTotal, creditApplied, totalDue } = this.invoiceTotals(
      price.amount,
      workspace.creditBalance,
      policy,
    );
    if (creditApplied > 0) {
      await this.workspaceRepo.adjustCreditBalance(sub.workspaceId, -creditApplied);
    }

    const graceDays = policy?.grace_days ?? this.config.get('BILLING_GRACE_DAYS');
    const expiresAt = computeGraceEndDate(periodStart, graceDays);
    const paymentCode = generatePaymentCode(this.config.get('PAYMENT_CODE_PREFIX'));

    const invoice = await this.invoicingRepo.createInvoice({
      workspaceId: sub.workspaceId,
      kind: 'subscription',
      subscriptionId: sub.id,
      planId: plan.id,
      priceId: price.id,
      interval: sub.interval,
      periodStart,
      periodEnd,
      lines: [
        {
          description: `Renewal: ${plan.name} (${sub.interval})`,
          quantity: 1,
          unit_amount: price.amount,
          amount: price.amount,
          ref_type: 'plan_price',
          ref_id: price.id,
        },
      ],
      subtotal,
      taxTotal,
      creditApplied,
      total: totalDue,
      status: totalDue === 0 ? 'paid' : 'open',
      paymentCode,
      paymentMethod: totalDue === 0 ? 'credit' : 'sepay_bank_transfer',
      dueAt: periodStart,
      expiresAt,
      paidAt: totalDue === 0 ? now : null,
      billingSnapshot: {
        companyName: workspace.billingProfile.company_name ?? null,
        taxCode: workspace.billingProfile.tax_code ?? null,
        address: workspace.billingProfile.address ?? null,
        invoiceEmail: workspace.billingProfile.invoice_email ?? null,
      },
      createdBy: null,
    });

    await this.catalogRepo.updateSubscription(sub.id, { lastInvoiceId: invoice.id });

    if (invoice.status === 'paid') {
      await this.applySubscriptionPayment(invoice.id);
    }

    return invoice;
  }

  async assignPlanForWorkspace(
    sub: SubscriptionEntity,
    plan: PlanEntity,
    interval: BillingInterval,
    actorUserId: string,
    reason: string,
  ) {
    const now = this.clock();
    if (plan.isDefaultPlan) {
      await this.downgradeSubscriptionToFree(sub, plan, now, reason);
      return;
    }
    const price = await this.catalogRepo.findActivePrice(plan.id, interval);
    const end = addBillingInterval(now, interval);
    await this.catalogRepo.updateSubscription(sub.id, {
      planId: plan.id,
      planVersion: plan.planVersion,
      priceId: price?.id ?? null,
      interval,
      status: 'active',
      currentPeriodStart: now,
      currentPeriodEnd: end,
      trialEndsAt: null,
      cancelAtPeriodEnd: false,
      cancelledAt: null,
      pendingChange: null,
      graceEndsAt: null,
      dunningStep: 0,
    });
    await this.workspaceRepo.syncSubscription(sub.workspaceId, {
      planId: plan.id,
      subscriptionId: sub.id,
      status: 'active',
    });
    await this.resourceLock.restoreLockedResources(sub.workspaceId);
    await this.resourceLock.lockOverLimitResources(sub.workspaceId, plan.entitlements);
    await this.provisionPlanBucketsForPeriod(sub.workspaceId, plan, plan.planVersion, now, end);
    await this.catalogRepo.recordSubscriptionEvent({
      workspaceId: sub.workspaceId,
      subscriptionId: sub.id,
      type: 'plan_migrated',
      actorUserId,
      reason,
      metadata: { from_plan_id: sub.planId, to_plan_id: plan.id },
    });
  }

  private async provisionPlanBucketsForPeriod(
    workspaceId: string,
    plan: PlanEntity,
    planVersion: number,
    periodStart: Date,
    periodEnd: Date,
  ): Promise<void> {
    const features = await this.catalogRepo.listFeatures();
    const entitlements = resolvePlanVersionEntitlements(plan, planVersion);
    for (const feature of features) {
      if (feature.type !== 'meter' || !feature.bucketKey) continue;
      const val = entitlements[feature.key];
      if (isUnlimited(val)) continue;
      const granted = resolveNumericLimit(val);
      if (granted > 0) {
        await this.bucketRepo.ensurePlanBucket({
          workspaceId,
          bucketKey: feature.bucketKey,
          granted,
          periodStart,
          periodEnd,
        });
      }
    }
  }

  private async sendDunningEmail(
    workspaceId: string,
    planName: string,
    periodEnd: Date,
    step: number,
  ): Promise<void> {
    if (!this.mailPort) return;
    try {
      const workspace = await this.workspaceRepo.findWorkspaceById(workspaceId);
      if (!workspace) return;
      const owner = await this.userRepo.findById(workspace.ownerUserId);
      const to = workspace.billingProfile.invoice_email ?? owner?.email;
      if (!to) return;
      const subject = `[KConnect] Renewal reminder #${step} for ${workspace.name} (${planName})`;
      const text = `Your ${planName} subscription renewal is due on ${periodEnd.toISOString().slice(0, 10)}. Please complete the SePay transfer in Settings -> Billing to avoid automatic downgrade to Free.`;
      await this.mailPort.send({ to, subject, text, html: `<p>${text}</p>` });
    } catch (err) {
      this.logger.warn({ err, workspaceId, step }, 'Failed to send dunning reminder email');
    }
  }

  private emitEntitlementsChanged(workspaceId: string, reason: string): void {
    this.events.emit(DOMAIN_EVENTS.ENTITLEMENTS_CHANGED, {
      workspaceId,
      reason,
    } satisfies EntitlementsChangedEvent);
  }
}

export type { EntitlementValue };
