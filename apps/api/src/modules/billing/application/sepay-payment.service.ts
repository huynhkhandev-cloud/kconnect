import { MetricsService } from '../../../common/observability/metrics.service';
import { randomUUID } from 'node:crypto';
import {
  Inject,
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
  Optional,
} from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import {
  sepayWebhookPayloadSchema,
  type PaymentTxSource,
  type SepayWebhookPayload,
} from '@kconnect/shared';
import { AppConfigService } from '../../../common/config/app-config.service';
import { AppError } from '../../../common/errors/app-error.util';
import {
  DOMAIN_EVENTS,
  type InvoiceEventPayload,
} from '../../../common/events/domain-events.constants';
import { JOB_LOCK_PORT, type JobLockPort } from '../../../common/jobs/job-lock.port';
import { MAIL_PORT, type MailPort } from '../../../common/mail/mail.port';
import { PlatformScope } from '../../../common/tenancy/platform-scope.util';
import { USER_REPOSITORY, type UserRepository } from '../../users';
import { WORKSPACE_REPOSITORY, type WorkspaceRepository } from '../../workspaces';
import {
  extractPaymentCode,
  LATE_PAYMENT_MAX_DAYS,
  verifySepayWebhookAuth,
} from '../domain/billing-math.util';
import {
  INVOICING_REPOSITORY,
  SEPAY_API_CLIENT_PORT,
  type DailyReconciliationReport,
  type InvoicingRepository,
  type SepayApiClientPort,
} from '../domain/invoicing.repository';
import type { InvoiceEntity, PaymentTransactionEntity } from '../domain/billing.entity';
import { SubscriptionBillingService } from './subscription-billing.service';

const RECONCILE_INTERVAL_MS = 2 * 60 * 1000; // every 2 min
const POLLER_INTERVAL_MS = 10 * 60 * 1000; // every 10 min per docs/19 §6
const LIFECYCLE_INTERVAL_MS = 60 * 60 * 1000; // hourly
const MAX_RAW_PAYLOAD_BYTES = 16 * 1024;
const HOUR_MS = 60 * 60 * 1000;

export interface HandleWebhookInput {
  rawBody: string;
  body: unknown;
  authHeader?: string;
  signatureHeader?: string;
  timestampHeader?: string;
  clientIp?: string;
}

export interface HandleTransactionResult {
  success: true;
  duplicate: boolean;
  transaction_id: string;
  status: string;
  invoice_id: string | null;
}

export interface PaymentSettlement {
  result: HandleTransactionResult;
  invoice?: InvoiceEntity;
}

export type PaymentResolution =
  | { action: 'assign'; invoiceId: string }
  | { action: 'ignore' }
  | { action: 'credit'; workspaceId: string };

function sanitizeRawPayload(payload: SepayWebhookPayload): Record<string, unknown> {
  const serialized = JSON.stringify(payload);
  if (Buffer.byteLength(serialized, 'utf8') <= MAX_RAW_PAYLOAD_BYTES) {
    return { ...payload };
  }
  return {
    id: payload.id,
    gateway: payload.gateway,
    accountNumber: payload.accountNumber,
    transferType: payload.transferType,
    transferAmount: payload.transferAmount,
    code: payload.code ?? null,
    truncated: true,
  };
}

function parseTransactionDate(raw: string): Date {
  // SePay sends "YYYY-MM-DD HH:mm:ss" (Vietnam UTC+7) or ISO string
  const trimmed = raw.trim();
  const normalized = trimmed.includes('T') ? trimmed : `${trimmed.replace(' ', 'T')}+07:00`;
  const parsed = new Date(normalized);
  return Number.isNaN(parsed.getTime()) ? new Date() : parsed;
}

@Injectable()
export class SepayPaymentService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(SepayPaymentService.name);
  private reconcileTimer: NodeJS.Timeout | null = null;
  private pollerTimer: NodeJS.Timeout | null = null;
  private lifecycleTimer: NodeJS.Timeout | null = null;
  private simulateApplyFailureOnce = false;

  constructor(
    private readonly metrics: MetricsService,
    @Inject(INVOICING_REPOSITORY)
    private readonly invoicingRepo: InvoicingRepository,
    @Inject(WORKSPACE_REPOSITORY)
    private readonly workspaceRepo: WorkspaceRepository,
    @Inject(USER_REPOSITORY)
    private readonly userRepo: UserRepository,
    private readonly subscriptionBilling: SubscriptionBillingService,
    private readonly config: AppConfigService,
    private readonly events: EventEmitter2,
    @Optional()
    @Inject(SEPAY_API_CLIENT_PORT)
    private readonly sepayApiClient?: SepayApiClientPort,
    @Optional()
    @Inject(JOB_LOCK_PORT)
    private readonly jobLock?: JobLockPort,
    @Optional()
    @Inject(MAIL_PORT)
    private readonly mailPort?: MailPort,
  ) {}

  /** Test-only hook for T-PAY-08 crash recovery verification. */
  armApplyFailureOnce(): void {
    this.simulateApplyFailureOnce = true;
  }

  onModuleInit(): void {
    if (this.config.get('NODE_ENV') === 'test' || !this.config.get('ENABLE_SCHEDULED_JOBS')) {
      return;
    }
    this.reconcileTimer = setInterval(() => {
      void this.reconcilePendingPaidInvoices().catch((err: unknown) => {
        this.logger.error({ err }, 'Payment reconciliation failed');
      });
    }, RECONCILE_INTERVAL_MS);
    this.reconcileTimer.unref();

    this.pollerTimer = setInterval(() => {
      if (!this.config.get('SEPAY_ENABLED') || !this.config.get('SEPAY_API_TOKEN')) return;
      void this.pollSepayTransactions().catch((err: unknown) => {
        this.logger.error({ err }, 'SePay poll failed, retaining the previous cursor');
      });
    }, POLLER_INTERVAL_MS);
    this.pollerTimer.unref();

    this.lifecycleTimer = setInterval(() => {
      if (this.config.get('SEPAY_ENABLED')) {
        void this.runDailyReport().catch((err: unknown) => {
          this.metrics.recordBillingEvent('daily_report_failure');
          this.logger.error({ err }, 'Daily SePay report failed');
        });
      }
      void this.subscriptionBilling.runBillingLifecycleTick(new Date()).catch((err: unknown) => {
        this.metrics.recordBillingEvent('lifecycle_failure');
        this.logger.error({ err }, 'Billing lifecycle job failed');
      });
    }, LIFECYCLE_INTERVAL_MS);
    this.lifecycleTimer.unref();
  }

  onModuleDestroy(): void {
    if (this.reconcileTimer) clearInterval(this.reconcileTimer);
    if (this.pollerTimer) clearInterval(this.pollerTimer);
    if (this.lifecycleTimer) clearInterval(this.lifecycleTimer);
  }

  /**
   * Entry point for `POST /api/v1/webhooks/sepay` (docs/19 §5.1–§5.2).
   */
  async handleWebhook(input: HandleWebhookInput): Promise<HandleTransactionResult> {
    // 1. Optional IP allow-list
    const allowlistRaw = this.config.get('SEPAY_IP_ALLOWLIST');
    if (allowlistRaw) {
      const allowedIps = allowlistRaw
        .split(',')
        .map((ip) => ip.trim())
        .filter(Boolean);
      if (
        allowedIps.length > 0 &&
        !allowedIps.includes(input.clientIp?.replace(/^::ffff:/, '') ?? '')
      ) {
        this.logger.warn(
          { clientIp: input.clientIp },
          'SePay webhook rejected: IP not in allowlist',
        );
        this.metrics.recordBillingEvent('webhook_unauthorized');
        throw new AppError('unauthenticated', 'Unauthorized webhook source IP');
      }
    }

    // 2. Authenticate Apikey (+ optional HMAC & 5-minute replay check)
    const authResult = verifySepayWebhookAuth({
      authHeader: input.authHeader,
      expectedApiKey: this.config.get('SEPAY_WEBHOOK_API_KEY'),
      previousApiKey: this.config.get('SEPAY_PREVIOUS_WEBHOOK_API_KEY'),
      previousKeyExpiresAt: this.config.get('SEPAY_PREVIOUS_KEY_EXPIRES_AT'),
      signatureHeader: input.signatureHeader,
      timestampHeader: input.timestampHeader,
      hmacSecret: this.config.get('SEPAY_WEBHOOK_SECRET'),
      rawBody: input.rawBody,
    });
    if (!authResult.ok) {
      this.metrics.recordBillingEvent('webhook_unauthorized');
      // Never log raw body or secrets on auth failure (docs/19 §5.1)
      this.logger.warn({ reason: authResult.reason }, 'SePay webhook authentication failed');
      throw new AppError('unauthenticated', 'Invalid SePay webhook credentials');
    }

    // 3. Validate payload with strict Zod integer amount checks
    const parsed = sepayWebhookPayloadSchema.safeParse(input.body);
    if (!parsed.success) {
      throw new AppError(
        'validation_failed',
        'Invalid SePay webhook payload',
        parsed.error.issues.map((i) => ({
          field: i.path.join('.') || 'payload',
          issue: i.message,
        })),
      );
    }

    return this.processTransaction(parsed.data, 'webhook', true);
  }

  /**
   * Core idempotent transaction processing pipeline shared by Webhook & Poller (docs/19 §5.2).
   */
  async processTransaction(
    payload: SepayWebhookPayload,
    source: PaymentTxSource,
    authOk: boolean,
  ): Promise<HandleTransactionResult> {
    return PlatformScope.run(
      { reason: `HandleSepayTransactionUseCase (${source}) sepay_id=${payload.id}` },
      async () => {
        const now = new Date();
        // Step 1: Idempotent insert into `payment_transactions` BEFORE business logic
        const { inserted, transaction } = await this.invoicingRepo.insertTransactionIdempotent({
          sepayId: payload.id,
          gateway: payload.gateway,
          accountNumber: payload.accountNumber,
          subAccount: payload.subAccount ?? null,
          transactionDate: parseTransactionDate(payload.transactionDate),
          transferType: payload.transferType,
          transferAmount: payload.transferAmount,
          accumulated: payload.accumulated ?? null,
          code: payload.code ?? null,
          content: payload.content,
          referenceCode: payload.referenceCode ?? null,
          description: payload.description ?? null,
          source,
          authOk,
          status: 'received',
          raw: sanitizeRawPayload(payload),
          receivedAt: now,
        });

        if (!inserted && transaction.status !== 'received') {
          return this.result(transaction, true);
        }

        const settlement = await this.invoicingRepo.runPaymentTransaction(async () => {
          const stored = await this.invoicingRepo.findTransactionById(transaction.id);
          if (!stored) throw new AppError('not_found', 'Transaction not found');
          if (stored.status !== 'received') return { result: this.result(stored, true) };
          return this.matchReceived(stored);
        });
        return this.completeSettlement(settlement);
      },
    );
  }

  private result(tx: PaymentTransactionEntity, duplicate: boolean): HandleTransactionResult {
    return {
      success: true,
      duplicate,
      transaction_id: tx.id,
      status: tx.status,
      invoice_id: tx.invoiceId,
    };
  }

  private async record(
    id: string,
    change: Parameters<InvoicingRepository['updateTransactionStatus']>[1],
    invoice?: InvoiceEntity,
  ): Promise<PaymentSettlement> {
    const updated = await this.invoicingRepo.updateTransactionStatus(id, change);
    if (!updated) throw new AppError('not_found', 'Transaction not found');
    return { result: this.result(updated, false), invoice };
  }

  private accounts(): string[] {
    return this.config
      .get('SEPAY_ACCOUNT_NUMBER')
      .split(',')
      .map((n) => n.trim())
      .filter(Boolean);
  }

  private async matchReceived(tx: PaymentTransactionEntity): Promise<PaymentSettlement> {
    if (
      !tx.authOk ||
      tx.transferType !== 'in' ||
      !this.accounts().includes(tx.accountNumber.trim())
    ) {
      return this.record(tx.id, {
        status: 'ignored',
        note: 'Unauthenticated, outbound or unknown receiving account',
      });
    }

    const code = extractPaymentCode(tx.code, tx.content, this.config.get('PAYMENT_CODE_PREFIX'));
    const invoice = code ? await this.invoicingRepo.findInvoiceByPaymentCode(code) : null;
    if (!invoice) {
      return this.record(tx.id, {
        status: 'unmatched',
        note: code ? 'No invoice matches payment code ' + code : 'No payment code detected',
      });
    }
    return this.applyTransfer(tx, invoice);
  }

  /** Called inside the same transaction as the platform audit entry. */
  async resolveUnmatched(
    transactionId: string,
    resolution: PaymentResolution,
    actorId: string,
    reason: string,
  ): Promise<PaymentSettlement> {
    const tx = await this.invoicingRepo.findTransactionById(transactionId);
    if (!tx) throw new AppError('not_found', 'Transaction not found');
    if (!tx.authOk || tx.status !== 'unmatched' || tx.transferType !== 'in') {
      throw new AppError(
        'invalid_status_transition',
        'Only unmatched incoming transfers can be resolved',
      );
    }
    if (resolution.action === 'assign') {
      const invoice = await this.invoicingRepo.findInvoiceById(resolution.invoiceId);
      if (!invoice) throw new AppError('not_found', 'Invoice not found');
      return this.applyTransfer(tx, invoice, { actorId, reason });
    }
    const credit = resolution.action === 'credit';
    if (credit) await this.credit(resolution.workspaceId, tx.transferAmount);
    return this.record(tx.id, {
      status: credit ? 'matched' : 'ignored',
      invoiceId: null,
      workspaceId: credit ? resolution.workspaceId : null,
      creditedAmount: credit ? tx.transferAmount : 0,
      matchedBy: 'admin',
      matchedAt: new Date(),
      note: reason,
    });
  }

  private async credit(workspaceId: string, amount: number): Promise<void> {
    const workspace = await this.workspaceRepo.adjustCreditBalance(workspaceId, amount);
    if (!workspace) throw new AppError('workspace_not_found', 'Workspace not found');
  }

  private async applyTransfer(
    tx: PaymentTransactionEntity,
    invoice: InvoiceEntity,
    manual?: { actorId: string; reason: string },
  ): Promise<PaymentSettlement> {
    const now = new Date();
    const applied = await this.invoicingRepo.applyPaymentToInvoiceAtomically({
      invoiceId: invoice.id,
      amount: tx.transferAmount,
      now,
      maxLateDays: LATE_PAYMENT_MAX_DAYS,
    });
    const link = { invoiceId: invoice.id, workspaceId: invoice.workspaceId };
    const matching = {
      ...link,
      matchedBy: manual ? ('admin' as const) : ('auto' as const),
      matchedAt: now,
      creditedAmount: applied.overpaidDelta,
    };
    if (manual && !['partial', 'paid'].includes(applied.outcome)) {
      throw new AppError('invalid_status_transition', 'Invoice cannot accept this transfer');
    }
    if (applied.outcome === 'already_paid') {
      await this.credit(invoice.workspaceId, tx.transferAmount);
      return this.record(tx.id, {
        ...matching,
        status: 'duplicate',
        note: 'Additional payment on a paid invoice credited to workspace balance',
      });
    }
    if (!applied.invoice || applied.outcome === 'void_or_too_old') {
      return this.record(tx.id, {
        ...link,
        status: 'unmatched',
        note: 'Invoice cannot accept payment',
      });
    }

    await this.invoicingRepo.createPayment({
      ...link,
      transactionId: tx.id,
      amount: tx.transferAmount,
      direction: 'in',
      method: 'sepay_bank_transfer',
      paidAt: now,
      recordedBy: manual?.actorId ?? null,
      note: manual?.reason ?? (applied.isLatePayment ? 'Late payment applied automatically' : null),
    });
    if (applied.overpaidDelta > 0) {
      await this.credit(invoice.workspaceId, applied.overpaidDelta);
    }
    const partial = applied.outcome === 'partial';
    return this.record(
      tx.id,
      {
        ...matching,
        status: partial ? 'partially_matched' : 'matched',
        note:
          manual?.reason ??
          (partial ? 'Short by ' + applied.invoice.amountRemaining + ' VND' : null),
      },
      applied.invoice,
    );
  }

  // Side effects must run only once, after Mongo has finished retrying the transaction.
  async completeSettlement({
    result,
    invoice,
  }: PaymentSettlement): Promise<HandleTransactionResult> {
    if (!invoice) return result;
    if (result.status === 'partially_matched') {
      await this.notifyOwnerPartialPayment(
        invoice.workspaceId,
        invoice.number,
        invoice.paymentCode,
        invoice.amountRemaining,
      );
      return result;
    }

    try {
      if (this.simulateApplyFailureOnce) {
        this.simulateApplyFailureOnce = false;
        throw new Error('Simulated crash between invoice paid and subscription applied');
      }
      await this.subscriptionBilling.applySubscriptionPayment(invoice.id);
    } catch (err) {
      this.logger.error(
        { err, invoiceId: invoice.id, transactionId: result.transaction_id },
        'Subscription activation pending reconciliation',
      );
      await this.invoicingRepo.updateTransactionStatus(result.transaction_id, {
        status: 'error',
        note: 'Subscription activation pending reconciliation retry',
      });
      return { ...result, status: 'error' };
    }
    await this.notifyPaid(invoice);
    return result;
  }

  async finishManualPayment(invoice: InvoiceEntity): Promise<void> {
    const { applied } = await this.subscriptionBilling.applySubscriptionPayment(invoice.id);
    if (applied) await this.notifyPaid(invoice);
  }

  private async notifyPaid(invoice: InvoiceEntity): Promise<void> {
    this.events.emit(DOMAIN_EVENTS.INVOICE_PAID, {
      workspaceId: invoice.workspaceId,
      invoiceId: invoice.id,
      invoiceNumber: invoice.number,
      amount: invoice.total,
      status: 'paid',
    } satisfies InvoiceEventPayload);
    await this.notifyOwnerPaymentReceipt(invoice.workspaceId, invoice.number, invoice.total);
  }

  /**
   * PaymentReconcileJob (T-PAY-08): finds any `paid` invoices where subscription activation
   * was interrupted (`applied_to_subscription_at === null`) and finishes applying them idempotently.
   */
  async reconcilePendingPaidInvoices(): Promise<{
    scanned: number;
    recovered: number;
    skipped?: 'locked';
  }> {
    const lockOwner = randomUUID();
    const acquired = this.jobLock
      ? await this.jobLock.acquire('billing:payment_reconcile', lockOwner, 60_000)
      : true;
    if (!acquired) {
      return { scanned: 0, recovered: 0, skipped: 'locked' };
    }

    try {
      return await PlatformScope.run(
        { reason: 'PaymentReconcileJob: recover paid invoices pending subscription activation' },
        async () => {
          const stale = await this.invoicingRepo.countStaleUnmatched(
            new Date(Date.now() - HOUR_MS),
          );
          if (stale) {
            this.metrics.recordBillingEvent('stale_unmatched_scan');
            this.logger.warn({ count: stale }, 'SePay transfers unmatched for over an hour');
          }
          const received = await this.invoicingRepo.listTransactions({
            status: 'received',
            limit: 50,
          });
          for (const tx of received) {
            const settlement = await this.invoicingRepo.runPaymentTransaction(async () => {
              const stored = await this.invoicingRepo.findTransactionById(tx.id);
              return stored?.status === 'received' ? this.matchReceived(stored) : null;
            });
            if (settlement) await this.completeSettlement(settlement);
          }
          const pending = await this.invoicingRepo.listPaidUnappliedInvoices(50);
          if (pending.length) this.metrics.recordBillingEvent('paid_unapplied_scan');
          let recovered = 0;
          for (const inv of pending) {
            const res = await this.subscriptionBilling.applySubscriptionPayment(inv.id);
            if (res.applied) {
              recovered += 1;
              await this.notifyPaid(inv);
              const errorTxs = await this.invoicingRepo.listTransactions({
                status: 'error',
                workspaceId: inv.workspaceId,
              });
              for (const tx of errorTxs.filter((t) => t.invoiceId === inv.id)) {
                await this.invoicingRepo.updateTransactionStatus(tx.id, {
                  status: 'matched',
                  note: 'Recovered by PaymentReconcileJob',
                });
              }
            }
          }
          return { scanned: pending.length, recovered };
        },
      );
    } catch (error) {
      this.metrics.recordBillingEvent('payment_reconcile_failure');
      throw error;
    } finally {
      if (this.jobLock) {
        await this.jobLock.release('billing:payment_reconcile', lockOwner);
      }
    }
  }

  /**
   * SepayPollerJob (T-PAY-09, docs/19 §6): pulls recent transactions over `[lastCursor - 1h, now]`
   * and feeds each through the identical idempotent pipeline (`source: 'poller'`).
   */
  async pollSepayTransactions(now: Date = new Date()): Promise<{
    fetched: number;
    newlyIngested: number;
    duplicates: number;
    skipped?: 'locked' | 'unavailable';
  }> {
    if (!this.sepayApiClient) {
      return { fetched: 0, newlyIngested: 0, duplicates: 0, skipped: 'unavailable' };
    }

    const lockOwner = randomUUID();
    const acquired = this.jobLock
      ? await this.jobLock.acquire('billing:sepay_poller', lockOwner, 90_000, now)
      : true;
    if (!acquired) {
      return { fetched: 0, newlyIngested: 0, duplicates: 0, skipped: 'locked' };
    }

    try {
      const cursor = await this.invoicingRepo.readPollCursor();
      const sinceDate = new Date(
        cursor ? cursor.getTime() - HOUR_MS : now.getTime() - 24 * HOUR_MS,
      );
      let newlyIngested = 0;
      let duplicates = 0;
      for (const accountNumber of this.accounts()) {
        const rows = await this.sepayApiClient.fetchTransactions({
          accountNumber,
          sinceDate,
          untilDate: now,
          limit: 5000,
        });
        for (const row of rows) {
          const res = await this.processTransaction(row, 'poller', true);
          if (res.duplicate) duplicates++;
          else {
            newlyIngested++;
            this.metrics.recordBillingEvent('poll_recovered');
          }
        }
      }
      await this.invoicingRepo.savePollCursor(now);
      if (newlyIngested > 0) {
        this.logger.warn(
          { newlyIngested, duplicates },
          'SepayPollerJob recovered transactions that had not arrived via webhook',
        );
      }

      return { fetched: newlyIngested + duplicates, newlyIngested, duplicates };
    } catch (error) {
      this.metrics.recordBillingEvent('poll_failure');
      throw error;
    } finally {
      if (this.jobLock) {
        await this.jobLock.release('billing:sepay_poller', lockOwner);
      }
    }
  }

  async runDailyReport(now = new Date()): Promise<void> {
    const owner = randomUUID();
    const key = 'platform:sepay_daily_report';
    if (this.jobLock && !(await this.jobLock.acquire(key, owner, 120_000, now))) return;
    try {
      const report = await this.getDailyReconciliationReport(
        new Date(now.getTime() - 24 * HOUR_MS),
      );
      if (await this.invoicingRepo.saveDailyReport(report)) {
        if (report.discrepancy_vnd) {
          this.metrics.recordBillingEvent('daily_mismatch');
          this.logger.error(report, 'SePay bank reconciliation mismatch');
        } else {
          this.logger.log(report, 'SePay daily reconciliation complete');
        }
      }
    } finally {
      await this.jobLock?.release(key, owner);
    }
  }

  async getDailyReconciliationReport(date: Date = new Date()): Promise<DailyReconciliationReport> {
    return this.invoicingRepo.getDailyReconciliationReport(date);
  }

  private async notifyOwnerPartialPayment(
    workspaceId: string,
    invoiceNumber: string,
    paymentCode: string,
    remainingVnd: number,
  ): Promise<void> {
    if (!this.mailPort) return;
    try {
      const workspace = await this.workspaceRepo.findWorkspaceById(workspaceId);
      if (!workspace) return;
      const owner = await this.userRepo.findById(workspace.ownerUserId);
      const to = workspace.billingProfile.invoice_email ?? owner?.email;
      if (!to) return;
      const text = `We received a partial payment for invoice ${invoiceNumber}. Remaining balance: ${remainingVnd.toLocaleString('en-US')} VND. Please transfer the remainder using the exact same transfer content: ${paymentCode}.`;
      await this.mailPort.send({
        to,
        subject: `[KConnect] Partial payment received for ${invoiceNumber}`,
        text,
        html: `<p>${text}</p>`,
      });
    } catch (err) {
      this.logger.warn({ err, workspaceId, invoiceNumber }, 'Failed to send partial payment email');
    }
  }

  private async notifyOwnerPaymentReceipt(
    workspaceId: string,
    invoiceNumber: string,
    totalVnd: number,
  ): Promise<void> {
    if (!this.mailPort) return;
    try {
      const workspace = await this.workspaceRepo.findWorkspaceById(workspaceId);
      if (!workspace) return;
      const owner = await this.userRepo.findById(workspace.ownerUserId);
      const to = workspace.billingProfile.invoice_email ?? owner?.email;
      if (!to) return;
      const text = `Payment confirmed for invoice ${invoiceNumber} (${totalVnd.toLocaleString('en-US')} VND). Your subscription is now active.`;
      await this.mailPort.send({
        to,
        subject: `[KConnect] Subscription active — Receipt ${invoiceNumber}`,
        text,
        html: `<p>${text}</p>`,
      });
    } catch (err) {
      this.logger.warn({ err, workspaceId, invoiceNumber }, 'Failed to send receipt email');
    }
  }
}
