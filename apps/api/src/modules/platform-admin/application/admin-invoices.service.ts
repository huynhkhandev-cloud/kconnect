import { Inject, Injectable } from '@nestjs/common';
import type { InvoiceStatus, SubscriptionStatus } from '@kconnect/shared';
import { AppError } from '../../../common/errors/app-error.util';
import { AppConfigService } from '../../../common/config/app-config.service';
import {
  BILLING_CATALOG_REPOSITORY,
  INVOICING_REPOSITORY,
  SepayPaymentService,
  SubscriptionBillingService,
  maskPayerAccountNumbers,
  type PaymentTransactionEntity,
  generatePaymentCode,
  presentInvoice,
  type BillingCatalogRepository,
  type InvoicingRepository,
  type InvoiceEntity,
} from '../../billing';
import { WORKSPACE_REPOSITORY, type WorkspaceRepository } from '../../workspaces';
import {
  PLATFORM_REPOSITORY,
  type AdminActor,
  type PlatformRepository,
} from '../domain/platform.repository';

type Reason = { reason: string };

export function presentAdminTransaction(tx: PaymentTransactionEntity) {
  return {
    id: tx.id,
    sepay_id: tx.sepayId,
    status: tx.status,
    source: tx.source,
    transfer_amount: tx.transferAmount,
    transfer_type: tx.transferType,
    transaction_date: tx.transactionDate,
    content: maskPayerAccountNumbers(tx.content),
    code: tx.code ? maskPayerAccountNumbers(tx.code) : null,
    invoice_id: tx.invoiceId,
    workspace_id: tx.workspaceId,
    matched_by: tx.matchedBy,
    matched_at: tx.matchedAt,
    received_at: tx.receivedAt,
  };
}

function summary(invoice: InvoiceEntity) {
  return {
    id: invoice.id,
    number: invoice.number,
    status: invoice.status,
    workspace_id: invoice.workspaceId,
    payment_code: invoice.paymentCode,
    amount_paid: invoice.amountPaid,
    amount_remaining: invoice.amountRemaining,
    total: invoice.total,
  };
}

@Injectable()
export class AdminInvoicesService {
  constructor(
    @Inject(PLATFORM_REPOSITORY) private readonly audit: PlatformRepository,
    @Inject(INVOICING_REPOSITORY) private readonly repo: InvoicingRepository,
    @Inject(BILLING_CATALOG_REPOSITORY) private readonly catalog: BillingCatalogRepository,
    @Inject(WORKSPACE_REPOSITORY) private readonly workspaces: WorkspaceRepository,
    private readonly sepay: SepayPaymentService,
    private readonly billing: SubscriptionBillingService,
    private readonly config: AppConfigService,
  ) {}

  async subscriptions(query: {
    page: number;
    workspace_id?: string;
    plan_id?: string;
    status?: SubscriptionStatus;
    limit: number;
  }) {
    const items = await this.catalog.listSubscriptions({
      workspaceIds: query.workspace_id ? [query.workspace_id] : undefined,
      skip: (query.page - 1) * query.limit,
      planId: query.plan_id,
      status: query.status,
      limit: query.limit,
    });
    return items.map((sub) => ({
      id: sub.id,
      workspace_id: sub.workspaceId,
      plan_id: sub.planId,
      plan_version: sub.planVersion,
      status: sub.status,
      interval: sub.interval,
      price_id: sub.priceId,
      current_period_start: sub.currentPeriodStart,
      current_period_end: sub.currentPeriodEnd,
      trial_ends_at: sub.trialEndsAt,
      grace_ends_at: sub.graceEndsAt,
      cancel_at_period_end: sub.cancelAtPeriodEnd,
      dunning_step: sub.dunningStep,
      dunning_paused: sub.dunningPaused,
    }));
  }

  async invoices(query: {
    page: number;
    code?: string;
    workspace_id?: string;
    status?: InvoiceStatus;
    limit: number;
  }) {
    const invoices = await this.repo.listAllInvoices({
      workspaceId: query.workspace_id,
      code: query.code,
      skip: (query.page - 1) * query.limit,
      status: query.status,
      limit: query.limit,
    });
    return invoices.map(presentInvoice);
  }

  async detail(id: string) {
    const invoice = await this.repo.findInvoiceById(id);
    if (!invoice) throw new AppError('not_found', 'Invoice not found');
    const [payments, transactions] = await Promise.all([
      this.repo.listPaymentsByInvoice(id),
      this.repo.listTransactions({ invoiceId: id, limit: 0 }),
    ]);
    return {
      ...presentInvoice(invoice),
      payments: payments.map((payment) => ({
        id: payment.id,
        amount: payment.amount,
        transaction_id: payment.transactionId,
        method: payment.method,
        direction: payment.direction,
        paid_at: payment.paidAt,
        reference:
          payment.method === 'manual' && payment.note
            ? maskPayerAccountNumbers(payment.note)
            : null,
      })),
      transactions: transactions.map(presentAdminTransaction),
    };
  }

  dunning(
    actor: AdminActor,
    targetId: string,
    input: Reason & { workspace_id: string; action: 'pause' | 'resume' | 'resend' },
  ) {
    return this.audit.execute(
      {
        actor,
        action: 'subscriptions.' + input.action + '_dunning',
        targetId,
        reason: input.reason,
        input,
      },
      async () => {
        const sub = await this.catalog.findSubscriptionByWorkspaceId(input.workspace_id);
        if (!sub || sub.id !== targetId) throw new AppError('not_found', 'Subscription not found');
        const plan = await this.catalog.findPlanById(sub.planId);
        const end = sub.currentPeriodEnd;
        if (
          !plan ||
          plan.isDefaultPlan ||
          !end ||
          !['active', 'past_due'].includes(sub.status) ||
          sub.cancelAtPeriodEnd
        )
          throw new AppError('version_conflict', 'Subscription does not renew');
        const before = { dunning_paused: sub.dunningPaused, dunning_step: sub.dunningStep };
        if (input.action === 'resend') {
          if (sub.dunningPaused || sub.dunningStep === 0)
            throw new AppError('version_conflict', 'No active reminder to resend');
          return {
            workspaceId: sub.workspaceId,
            before,
            after: { ...before, reminder_requested: true },
            onCommit: () =>
              this.billing.sendDunningEmail(sub.workspaceId, plan.name, end, sub.dunningStep),
          };
        }
        const updated = await this.catalog.updateSubscription(sub.id, {
          dunningPaused: input.action === 'pause',
        });
        if (!updated) throw new AppError('version_conflict', 'Subscription changed');
        return {
          workspaceId: sub.workspaceId,
          before,
          after: { ...before, dunning_paused: updated.dunningPaused },
        };
      },
    );
  }

  extend(actor: AdminActor, targetId: string, input: Reason & { days: number }) {
    return this.audit.execute(
      { actor, action: 'invoices.extend_expiry', targetId, reason: input.reason, input },
      async () => {
        const invoice = await this.requireInvoice(targetId);
        const date = new Date(
          Math.max(Date.now(), invoice.expiresAt.getTime()) + input.days * 86400000,
        );
        const updated = await this.repo.extendInvoiceExpiry(targetId, date);
        if (!updated) throw new AppError('version_conflict', 'Invoice cannot be extended');
        return {
          workspaceId: invoice.workspaceId,
          before: { ...summary(invoice), expires_at: invoice.expiresAt },
          after: { ...summary(updated), expires_at: updated.expiresAt },
        };
      },
    );
  }

  private async requireInvoice(id: string) {
    const invoice = await this.repo.findInvoiceById(id);
    if (!invoice) throw new AppError('not_found', 'Invoice not found');
    if (invoice.kind === 'credit_note')
      throw new AppError('version_conflict', 'Credit notes cannot be modified');
    return invoice;
  }

  private paymentCode() {
    return generatePaymentCode(this.config.get('PAYMENT_CODE_PREFIX'));
  }

  voidInvoice(actor: AdminActor, targetId: string, input: Reason) {
    return this.audit.execute(
      { actor, action: 'invoices.void', targetId, reason: input.reason, input },
      async () => {
        const invoice = await this.requireInvoice(targetId);
        if (invoice.amountPaid > 0)
          throw new AppError('version_conflict', 'Resolve partial payments before voiding');
        const updated = await this.repo.voidInvoice(targetId, input.reason, new Date());
        if (!updated) throw new AppError('version_conflict', 'Invoice cannot be voided');
        if (invoice.creditApplied > 0)
          await this.creditWorkspace(invoice.workspaceId, invoice.creditApplied);
        return {
          workspaceId: invoice.workspaceId,
          before: summary(invoice),
          after: { ...summary(updated), credit_restored: invoice.creditApplied },
        };
      },
    );
  }

  regenerate(actor: AdminActor, targetId: string, input: Reason) {
    return this.audit.execute(
      { actor, action: 'invoices.regenerate_code', targetId, reason: input.reason, input },
      async () => {
        const invoice = await this.requireInvoice(targetId);
        const updated = await this.repo.regeneratePaymentCode(targetId, this.paymentCode());
        if (!updated)
          throw new AppError(
            'version_conflict',
            'Cannot change code for a settled or void invoice',
          );
        const expiresAt = new Date(Date.now() + this.config.get('INVOICE_EXPIRY_HOURS') * 3600000);
        const extended = await this.repo.extendInvoiceExpiry(targetId, expiresAt);
        if (!extended) throw new AppError('version_conflict', 'Invoice has changed');
        return {
          workspaceId: invoice.workspaceId,
          before: summary(invoice),
          after: { ...summary(extended), expires_at: expiresAt },
        };
      },
    );
  }

  settle(actor: AdminActor, targetId: string, input: Reason & { reference: string }) {
    return this.audit.execute(
      { actor, action: 'invoices.mark_paid', targetId, reason: input.reason, input },
      async () => {
        const invoice = await this.requireInvoice(targetId);
        if (!['open', 'expired'].includes(invoice.status) || invoice.amountRemaining <= 0)
          throw new AppError('version_conflict', 'No outstanding balance');
        const now = new Date();
        const applied = await this.repo.applyPaymentToInvoiceAtomically({
          invoiceId: targetId,
          amount: invoice.amountRemaining,
          now,
          maxLateDays: 30,
          method: 'manual',
        });
        const paid = applied.invoice;
        if (applied.outcome !== 'paid' || !paid)
          throw new AppError('version_conflict', 'Invoice cannot be settled');
        const payment = await this.repo.createPayment({
          workspaceId: invoice.workspaceId,
          invoiceId: targetId,
          transactionId: null,
          amount: invoice.amountRemaining,
          direction: 'in',
          method: 'manual',
          paidAt: now,
          recordedBy: actor.id,
          note: input.reference,
        });
        return {
          workspaceId: invoice.workspaceId,
          before: summary(invoice),
          after: { ...summary(paid), payment_id: payment.id, reference: input.reference },
          onCommit: () => this.sepay.finishManualPayment(paid),
        };
      },
    );
  }

  private async creditWorkspace(workspaceId: string, amount: number) {
    if (!(await this.workspaces.adjustCreditBalance(workspaceId, amount))) {
      throw new AppError('workspace_not_found', 'Could not credit workspace');
    }
  }

  credit(
    actor: AdminActor,
    targetId: string,
    input: Reason & { amount: number; reference?: string },
  ) {
    const refund = Boolean(input.reference);
    const action = refund ? 'invoices.refund' : 'invoices.credit_note';
    return this.audit.execute(
      { actor, action, targetId, reason: input.reason, input },
      async () => {
        const invoice = await this.requireInvoice(targetId);
        if (invoice.status !== 'paid' || !invoice.appliedToSubscriptionAt)
          throw new AppError('version_conflict', 'Invoice must be fully settled');
        const payments = await this.repo.listPaymentsByInvoice(targetId);
        const previous = payments
          .filter((payment) => payment.direction === 'out')
          .reduce((sum, payment) => sum + payment.amount, 0);
        const remaining = invoice.total - previous;
        if (input.amount > remaining)
          throw new AppError('version_conflict', 'Credit exceeds the remaining paid amount');
        const updated = await this.repo.recordInvoiceCredit(
          targetId,
          input.amount,
          previous,
          input.amount === remaining,
        );
        if (!updated) throw new AppError('version_conflict', 'Invoice balance has changed');
        const now = new Date();
        const method = refund ? 'manual' : 'credit';
        if (!refund) await this.creditWorkspace(invoice.workspaceId, input.amount);
        const payment = await this.repo.createPayment({
          workspaceId: invoice.workspaceId,
          invoiceId: targetId,
          transactionId: null,
          amount: input.amount,
          direction: 'out',
          method,
          recordedBy: actor.id,
          paidAt: now,
          note: input.reference ?? input.reason,
        });
        const note = await this.repo.createInvoice({
          workspaceId: invoice.workspaceId,
          kind: 'credit_note',
          subscriptionId: invoice.subscriptionId,
          planId: null,
          priceId: null,
          periodStart: null,
          periodEnd: null,
          interval: null,
          status: 'paid',
          paymentMethod: method,
          paymentCode: this.paymentCode(),
          subtotal: input.amount,
          total: input.amount,
          dueAt: now,
          expiresAt: now,
          paidAt: now,
          createdBy: actor.id,
          billingSnapshot: invoice.billingSnapshot,
          lines: [
            {
              description: 'Credit for ' + invoice.number,
              quantity: 1,
              amount: input.amount,
              unit_amount: input.amount,
              ref_type: 'invoice',
              ref_id: targetId,
            },
          ],
        });
        return {
          workspaceId: invoice.workspaceId,
          before: { ...summary(invoice), credited: previous },
          after: {
            ...summary(updated),
            payment_id: payment.id,
            credit_note_id: note.id,
            credited: previous + input.amount,
            reference: input.reference ?? null,
          },
        };
      },
    );
  }
}
