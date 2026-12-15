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
import { SubscriptionBillingService } from './subscription-billing.service';

const RECONCILE_INTERVAL_MS = 2 * 60 * 1000; // every 2 min
const POLLER_INTERVAL_MS = 10 * 60 * 1000; // every 10 min per docs/19 §6
const LIFECYCLE_INTERVAL_MS = 60 * 60 * 1000; // hourly
const MAX_RAW_PAYLOAD_BYTES = 16 * 1024;
const LOCK_OWNER_ID = `sepay-worker-${process.pid}`;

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
  private lastPollCursor: Date | null = null;
  private simulateApplyFailureOnce = false;

  constructor(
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
      void this.reconcilePendingPaidInvoices();
    }, RECONCILE_INTERVAL_MS);
    this.reconcileTimer.unref();

    this.pollerTimer = setInterval(() => {
      void this.pollSepayTransactions();
    }, POLLER_INTERVAL_MS);
    this.pollerTimer.unref();

    this.lifecycleTimer = setInterval(() => {
      void this.subscriptionBilling.runBillingLifecycleTick(new Date());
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
    if (allowlistRaw && input.clientIp) {
      const allowedIps = allowlistRaw
        .split(',')
        .map((ip) => ip.trim())
        .filter(Boolean);
      if (allowedIps.length > 0 && !allowedIps.includes(input.clientIp)) {
        this.logger.warn(
          { clientIp: input.clientIp },
          'SePay webhook rejected: IP not in allowlist',
        );
        throw new AppError('unauthenticated', 'Unauthorized webhook source IP');
      }
    }

    // 2. Authenticate Apikey (+ optional HMAC & 5-minute replay check)
    const authResult = verifySepayWebhookAuth({
      authHeader: input.authHeader,
      expectedApiKey: this.config.get('SEPAY_WEBHOOK_API_KEY'),
      signatureHeader: input.signatureHeader,
      timestampHeader: input.timestampHeader,
      hmacSecret: this.config.get('SEPAY_WEBHOOK_SECRET'),
      rawBody: input.rawBody,
    });
    if (!authResult.ok) {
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
        const configuredAccounts = this.config
          .get('SEPAY_ACCOUNT_NUMBER')
          .split(',')
          .map((a) => a.trim())
          .filter(Boolean);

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

        if (!inserted) {
          return {
            success: true,
            duplicate: true,
            transaction_id: transaction.id,
            status: transaction.status,
            invoice_id: transaction.invoiceId,
          };
        }

        // Step 2: Check receiving account & transfer direction
        if (
          configuredAccounts.length > 0 &&
          !configuredAccounts.includes(payload.accountNumber.trim())
        ) {
          await this.invoicingRepo.updateTransactionStatus(transaction.id, {
            status: 'ignored',
            note: 'Receiving account does not match configured SEPAY_ACCOUNT_NUMBER',
          });
          return {
            success: true,
            duplicate: false,
            transaction_id: transaction.id,
            status: 'ignored',
            invoice_id: null,
          };
        }

        if (payload.transferType !== 'in') {
          await this.invoicingRepo.updateTransactionStatus(transaction.id, {
            status: 'ignored',
            note: 'Outbound transfer ignored',
          });
          return {
            success: true,
            duplicate: false,
            transaction_id: transaction.id,
            status: 'ignored',
            invoice_id: null,
          };
        }

        // Step 3: Extract payment code from SePay `code` or normalized bank `content`
        const prefix = this.config.get('PAYMENT_CODE_PREFIX');
        const extractedCode = extractPaymentCode(payload.code, payload.content, prefix);
        if (!extractedCode) {
          await this.invoicingRepo.updateTransactionStatus(transaction.id, {
            status: 'unmatched',
            note: 'No payment code detected in transaction content',
          });
          return {
            success: true,
            duplicate: false,
            transaction_id: transaction.id,
            status: 'unmatched',
            invoice_id: null,
          };
        }

        // Step 4: Find invoice by payment_code
        const invoice = await this.invoicingRepo.findInvoiceByPaymentCode(extractedCode);
        if (!invoice) {
          await this.invoicingRepo.updateTransactionStatus(transaction.id, {
            status: 'unmatched',
            note: `No invoice matches payment code ${extractedCode}`,
          });
          return {
            success: true,
            duplicate: false,
            transaction_id: transaction.id,
            status: 'unmatched',
            invoice_id: null,
          };
        }

        // Step 5: Apply payment atomically to the invoice
        const applied = await this.invoicingRepo.applyPaymentToInvoiceAtomically({
          invoiceId: invoice.id,
          amount: payload.transferAmount,
          now,
          maxLateDays: LATE_PAYMENT_MAX_DAYS,
        });

        if (applied.outcome === 'already_paid') {
          // Money received twice for an already-paid invoice -> credit workspace balance + flag duplicate
          await this.workspaceRepo.adjustCreditBalance(invoice.workspaceId, payload.transferAmount);
          await this.invoicingRepo.updateTransactionStatus(transaction.id, {
            status: 'duplicate',
            invoiceId: invoice.id,
            workspaceId: invoice.workspaceId,
            matchedBy: 'auto',
            matchedAt: now,
            note: 'Duplicate payment on already-paid invoice; credited to workspace balance',
          });
          return {
            success: true,
            duplicate: false,
            transaction_id: transaction.id,
            status: 'duplicate',
            invoice_id: invoice.id,
          };
        }

        if (applied.outcome === 'void_or_too_old' || applied.outcome === 'not_found') {
          await this.invoicingRepo.updateTransactionStatus(transaction.id, {
            status: 'unmatched',
            invoiceId: invoice.id,
            workspaceId: invoice.workspaceId,
            note: `Invoice status '${invoice.status}' cannot accept automatic payment`,
          });
          return {
            success: true,
            duplicate: false,
            transaction_id: transaction.id,
            status: 'unmatched',
            invoice_id: invoice.id,
          };
        }

        // Step 6: Record tenant payment row + credit any overpayment to workspace credit_balance
        await this.invoicingRepo.createPayment({
          workspaceId: invoice.workspaceId,
          invoiceId: invoice.id,
          transactionId: transaction.id,
          amount: payload.transferAmount,
          direction: 'in',
          method: 'sepay_bank_transfer',
          paidAt: now,
          recordedBy: null,
          note: applied.isLatePayment ? 'Late payment applied automatically' : null,
        });

        if (applied.overpaidDelta > 0) {
          await this.workspaceRepo.adjustCreditBalance(invoice.workspaceId, applied.overpaidDelta);
        }

        if (applied.outcome === 'partial') {
          await this.invoicingRepo.updateTransactionStatus(transaction.id, {
            status: 'partially_matched',
            invoiceId: invoice.id,
            workspaceId: invoice.workspaceId,
            matchedBy: 'auto',
            matchedAt: now,
            note: `Short by ${applied.invoice?.amountRemaining ?? 0} VND`,
          });
          await this.notifyOwnerPartialPayment(
            invoice.workspaceId,
            invoice.number,
            invoice.paymentCode,
            applied.invoice?.amountRemaining ?? 0,
          );
          return {
            success: true,
            duplicate: false,
            transaction_id: transaction.id,
            status: 'partially_matched',
            invoice_id: invoice.id,
          };
        }

        // Full payment matched!
        await this.invoicingRepo.updateTransactionStatus(transaction.id, {
          status: 'matched',
          invoiceId: invoice.id,
          workspaceId: invoice.workspaceId,
          matchedBy: 'auto',
          matchedAt: now,
          note: applied.isLatePayment ? 'Late payment matched' : null,
        });

        // Emit invoice.paid domain event (triggers realtime `billing.invoice_paid` + receipt email)
        this.events.emit(DOMAIN_EVENTS.INVOICE_PAID, {
          workspaceId: invoice.workspaceId,
          invoiceId: invoice.id,
          invoiceNumber: invoice.number,
          amount: invoice.total,
          status: 'paid',
        } satisfies InvoiceEventPayload);

        // Step 7: Apply subscription activation/renewal/upgrade (if crash happens, PaymentReconcileJob retries!)
        try {
          if (this.simulateApplyFailureOnce) {
            this.simulateApplyFailureOnce = false;
            throw new Error('Simulated crash between invoice paid and subscription applied');
          }
          await this.subscriptionBilling.applySubscriptionPayment(invoice.id);
        } catch (err) {
          this.logger.error(
            { err, invoiceId: invoice.id, transactionId: transaction.id },
            'Subscription application failed after invoice paid; flagging tx error for PaymentReconcileJob',
          );
          await this.invoicingRepo.updateTransactionStatus(transaction.id, {
            status: 'error',
            note: 'Subscription activation pending reconciliation retry',
          });
          return {
            success: true,
            duplicate: false,
            transaction_id: transaction.id,
            status: 'error',
            invoice_id: invoice.id,
          };
        }

        await this.notifyOwnerPaymentReceipt(invoice.workspaceId, invoice.number, invoice.total);

        return {
          success: true,
          duplicate: false,
          transaction_id: transaction.id,
          status: 'matched',
          invoice_id: invoice.id,
        };
      },
    );
  }

  /**
   * PaymentReconcileJob (T-PAY-08): finds any `paid` invoices where subscription activation
   * was interrupted (`applied_to_subscription_at === null`) and finishes applying them idempotently.
   */
  async reconcilePendingPaidInvoices(): Promise<{ scanned: number; recovered: number }> {
    const acquired = this.jobLock
      ? await this.jobLock.acquire('billing:payment_reconcile', LOCK_OWNER_ID, 60_000)
      : true;
    if (!acquired) {
      return { scanned: 0, recovered: 0 };
    }

    try {
      return await PlatformScope.run(
        { reason: 'PaymentReconcileJob: recover paid invoices pending subscription activation' },
        async () => {
          const pending = await this.invoicingRepo.listPaidUnappliedInvoices(50);
          let recovered = 0;
          for (const inv of pending) {
            const res = await this.subscriptionBilling.applySubscriptionPayment(inv.id);
            if (res.applied) {
              recovered += 1;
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
    } finally {
      if (this.jobLock) {
        await this.jobLock.release('billing:payment_reconcile', LOCK_OWNER_ID);
      }
    }
  }

  /**
   * SepayPollerJob (T-PAY-09, docs/19 §6): pulls recent transactions over `[lastCursor - 1h, now]`
   * and feeds each through the identical idempotent pipeline (`source: 'poller'`).
   */
  async pollSepayTransactions(
    now: Date = new Date(),
  ): Promise<{ fetched: number; newlyIngested: number; duplicates: number }> {
    if (!this.sepayApiClient) {
      return { fetched: 0, newlyIngested: 0, duplicates: 0 };
    }

    const acquired = this.jobLock
      ? await this.jobLock.acquire('billing:sepay_poller', LOCK_OWNER_ID, 90_000, now)
      : true;
    if (!acquired) {
      return { fetched: 0, newlyIngested: 0, duplicates: 0 };
    }

    try {
      const lookbackMs = 60 * 60 * 1000;
      const sinceDate = this.lastPollCursor
        ? new Date(this.lastPollCursor.getTime() - lookbackMs)
        : new Date(now.getTime() - 24 * 60 * 60 * 1000);

      const primaryAccount = this.config.get('SEPAY_ACCOUNT_NUMBER').split(',')[0]?.trim();
      const rows = await this.sepayApiClient.fetchTransactions({
        accountNumber: primaryAccount,
        sinceDate,
        limit: 100,
      });

      let newlyIngested = 0;
      let duplicates = 0;
      for (const row of rows) {
        const res = await this.processTransaction(row, 'poller', true);
        if (res.duplicate) {
          duplicates += 1;
        } else {
          newlyIngested += 1;
        }
      }

      this.lastPollCursor = now;
      if (newlyIngested > 0) {
        this.logger.warn(
          { newlyIngested, duplicates },
          'SepayPollerJob recovered transactions that had not arrived via webhook',
        );
      }

      return { fetched: rows.length, newlyIngested, duplicates };
    } finally {
      if (this.jobLock) {
        await this.jobLock.release('billing:sepay_poller', LOCK_OWNER_ID);
      }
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
