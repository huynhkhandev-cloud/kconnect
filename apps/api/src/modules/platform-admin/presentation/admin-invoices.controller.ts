import {
  Body,
  Controller,
  Get,
  Post,
  HttpCode,
  Param,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { z } from 'zod';
import { ZodValidationPipe } from '../../../common/http/zod-validation.pipe';
import { SkipTenantGuard } from '../../../common/tenancy/workspace-capability.decorator';
import { AdminInvoicesService } from '../application/admin-invoices.service';
import { PlatformGuard, PlatformAccess, type AdminRequest } from './platform.guard';
import {
  id,
  subscriptionsQuery,
  dunningBody,
  extendExpiryBody,
  invoicesQuery,
  reasonBody,
  manualBody,
  noteBody,
  refundBody,
} from './platform.dto';

@Controller('admin')
@SkipTenantGuard()
@UseGuards(PlatformGuard)
@PlatformAccess(['super_admin', 'finance'])
export class AdminInvoicesController {
  constructor(private readonly billing: AdminInvoicesService) {}

  @Get('subscriptions')
  subscriptions(
    @Query(new ZodValidationPipe(subscriptionsQuery)) query: z.infer<typeof subscriptionsQuery>,
  ) {
    return this.billing.subscriptions(query);
  }

  @Get('invoices')
  invoices(@Query(new ZodValidationPipe(invoicesQuery)) query: z.infer<typeof invoicesQuery>) {
    return this.billing.invoices(query);
  }

  @Post('subscriptions/:id/dunning')
  @HttpCode(200)
  dunning(
    @Req() req: AdminRequest,
    @Param('id', new ZodValidationPipe(id)) target: string,
    @Body(new ZodValidationPipe(dunningBody)) body: z.infer<typeof dunningBody>,
  ) {
    return this.billing.dunning(req.actor, target, body);
  }

  @Get('invoices/:id')
  details(@Param('id', new ZodValidationPipe(id)) invoiceId: string) {
    return this.billing.detail(invoiceId);
  }

  @Post('invoices/:id/extend-expiry')
  @HttpCode(200)
  extend(
    @Req() req: AdminRequest,
    @Param('id', new ZodValidationPipe(id)) target: string,
    @Body(new ZodValidationPipe(extendExpiryBody)) body: z.infer<typeof extendExpiryBody>,
  ) {
    return this.billing.extend(req.actor, target, body);
  }

  @Post('invoices/:id/void')
  @HttpCode(200)
  voidInvoice(
    @Req() req: AdminRequest,
    @Param('id', new ZodValidationPipe(id)) invoiceId: string,
    @Body(new ZodValidationPipe(reasonBody)) body: z.infer<typeof reasonBody>,
  ) {
    return this.billing.voidInvoice(req.actor, invoiceId, body);
  }

  @Post('invoices/:id/regenerate-code')
  @HttpCode(200)
  regenerate(
    @Req() req: AdminRequest,
    @Param('id', new ZodValidationPipe(id)) invoiceId: string,
    @Body(new ZodValidationPipe(reasonBody)) body: z.infer<typeof reasonBody>,
  ) {
    return this.billing.regenerate(req.actor, invoiceId, body);
  }

  @Post('invoices/:id/mark-paid')
  @HttpCode(200)
  settle(
    @Req() req: AdminRequest,
    @Param('id', new ZodValidationPipe(id)) invoiceId: string,
    @Body(new ZodValidationPipe(manualBody)) body: z.infer<typeof manualBody>,
  ) {
    return this.billing.settle(req.actor, invoiceId, body);
  }

  @Post('invoices/:id/credit-note')
  @HttpCode(200)
  credit(
    @Req() req: AdminRequest,
    @Param('id', new ZodValidationPipe(id)) invoiceId: string,
    @Body(new ZodValidationPipe(noteBody)) body: z.infer<typeof noteBody>,
  ) {
    return this.billing.credit(req.actor, invoiceId, body);
  }

  @Post('invoices/:id/refund')
  @HttpCode(200)
  @PlatformAccess(['super_admin', 'finance'], true)
  refund(
    @Req() req: AdminRequest,
    @Param('id', new ZodValidationPipe(id)) invoiceId: string,
    @Body(new ZodValidationPipe(refundBody)) body: z.infer<typeof refundBody>,
  ) {
    return this.billing.credit(req.actor, invoiceId, body);
  }
}
