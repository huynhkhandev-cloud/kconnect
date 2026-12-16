import { SkipEnvelope } from '../../../common/http/envelope.decorator';
import { createCsvStream } from '../../reports';
import {
  Body,
  Controller,
  Get,
  HttpCode,
  Inject,
  Param,
  Post,
  Query,
  Req,
  UseGuards,
  StreamableFile,
} from '@nestjs/common';
import type { z } from 'zod';
import { ThrottleProfile } from '../../../common/http/throttle-profile.decorator';
import { ZodValidationPipe } from '../../../common/http/zod-validation.pipe';
import { SkipTenantGuard } from '../../../common/tenancy/workspace-capability.decorator';
import {
  INVOICING_REPOSITORY,
  maskPayerAccountNumbers,
  SepayPaymentService,
  type InvoicingRepository,
} from '../../billing';
import { PlatformService } from '../application/platform.service';
import { PLATFORM_REPOSITORY, type PlatformRepository } from '../domain/platform.repository';
import { PlatformAccess, PlatformGuard, type AdminRequest } from './platform.guard';
import {
  assignBody,
  auditQuery,
  creditBody,
  id,
  reasonBody,
  reportQuery,
  roleBody,
  stepUpBody,
  txQuery,
} from './platform.dto';

@Controller('admin')
@SkipTenantGuard()
@UseGuards(PlatformGuard)
export class PlatformController {
  constructor(
    private readonly platform: PlatformService,
    private readonly sepay: SepayPaymentService,
    @Inject(PLATFORM_REPOSITORY) private readonly store: PlatformRepository,
    @Inject(INVOICING_REPOSITORY) private readonly invoices: InvoicingRepository,
  ) {}

  @Post('step-up')
  @HttpCode(200)
  @ThrottleProfile('login')
  @PlatformAccess(['super_admin', 'finance', 'support'])
  stepUp(
    @Req() req: AdminRequest,
    @Body(new ZodValidationPipe(stepUpBody)) body: z.infer<typeof stepUpBody>,
  ) {
    return this.platform.stepUp(req.actor, req.user.sid, body.password, body.code);
  }

  @Post('users/:id/platform-role')
  @HttpCode(200)
  @PlatformAccess(['super_admin'], true)
  role(
    @Req() req: AdminRequest,
    @Param('id', new ZodValidationPipe(id)) userId: string,
    @Body(new ZodValidationPipe(roleBody)) body: z.infer<typeof roleBody>,
  ) {
    return this.platform.changeRole(req.actor, userId, body.platform_role, body.reason);
  }

  @Get('payment-transactions')
  @PlatformAccess(['super_admin', 'finance'])
  async transactions(@Query(new ZodValidationPipe(txQuery)) query: z.infer<typeof txQuery>) {
    const list = await this.invoices.listTransactions({
      status: query.status,
      workspaceId: query.workspace_id,
      code: query.code,
      limit: query.limit,
    });
    return list.map((tx) => ({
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
    }));
  }

  @Post('payment-transactions/:id/assign')
  @HttpCode(200)
  @PlatformAccess(['super_admin', 'finance'])
  assign(
    @Req() req: AdminRequest,
    @Param('id', new ZodValidationPipe(id)) tx: string,
    @Body(new ZodValidationPipe(assignBody)) body: z.infer<typeof assignBody>,
  ) {
    return this.platform.resolve(
      req.actor,
      tx,
      { action: 'assign', invoiceId: body.invoice_id },
      body.reason,
    );
  }

  @Post('payment-transactions/:id/credit')
  @HttpCode(200)
  @PlatformAccess(['super_admin', 'finance'])
  credit(
    @Req() req: AdminRequest,
    @Param('id', new ZodValidationPipe(id)) tx: string,
    @Body(new ZodValidationPipe(creditBody)) body: z.infer<typeof creditBody>,
  ) {
    return this.platform.resolve(
      req.actor,
      tx,
      { action: 'credit', workspaceId: body.workspace_id },
      body.reason,
    );
  }

  @Post('payment-transactions/:id/ignore')
  @HttpCode(200)
  @PlatformAccess(['super_admin', 'finance'])
  ignore(
    @Req() req: AdminRequest,
    @Param('id', new ZodValidationPipe(id)) tx: string,
    @Body(new ZodValidationPipe(reasonBody)) body: z.infer<typeof reasonBody>,
  ) {
    return this.platform.resolve(req.actor, tx, { action: 'ignore' }, body.reason);
  }

  @Get('reconciliation/daily')
  @PlatformAccess(['super_admin', 'finance'])
  report(@Query(new ZodValidationPipe(reportQuery)) query: z.infer<typeof reportQuery>) {
    return this.sepay.getDailyReconciliationReport(
      query.date ? new Date(query.date + 'T00:00:00+07:00') : new Date(),
    );
  }

  @SkipEnvelope()
  @Get('audit-logs/export')
  @PlatformAccess(['super_admin'])
  async exportAudit(@Query(new ZodValidationPipe(auditQuery)) query: z.infer<typeof auditQuery>) {
    const records = await this.store.audit(query);
    const headers = [
      'created_at',
      'actor_user_id',
      'platform_role',
      'action',
      'target_type',
      'target_id',
      'workspace_id',
      'reason',
      'request_id',
      'ip',
      'user_agent',
      'before',
      'after',
    ];
    const rows = records.map((record) =>
      headers.map((column) => {
        const value = record[column];
        if (value instanceof Date) return value.toISOString();
        return value && typeof value === 'object' ? JSON.stringify(value) : value;
      }),
    );
    return new StreamableFile(createCsvStream(headers, rows), {
      type: 'text/csv; charset=utf-8',
      disposition: 'attachment; filename="platform-audit.csv"',
    });
  }

  @Get('audit-logs')
  @PlatformAccess(['super_admin', 'finance', 'support'])
  audit(
    @Req() req: AdminRequest,
    @Query(new ZodValidationPipe(auditQuery)) query: z.infer<typeof auditQuery>,
  ) {
    return this.store.audit(
      req.actor.role === 'super_admin' ? query : { ...query, actor_user_id: req.actor.id },
    );
  }
}
