import { Body, Controller, Get, HttpCode, HttpStatus, Param, Patch, Post } from '@nestjs/common';
import {
  checkoutRequestSchema,
  objectIdSchema,
  purchaseAddOnRequestSchema,
  scheduleDowngradeRequestSchema,
  startTrialRequestSchema,
  workspaceBillingProfileSchema,
  type CheckoutRequest,
  type PurchaseAddOnRequest,
  type ScheduleDowngradeRequest,
  type StartTrialRequest,
  type WorkspaceBillingProfile,
} from '@kconnect/shared';
import { CurrentUser, Roles } from '../../../common/auth/auth.decorator';
import type { AuthenticatedUser } from '../../../common/auth/auth-user.types';
import { ZodValidationPipe } from '../../../common/http/zod-validation.pipe';
import { RequireWorkspaceCapability } from '../../../common/tenancy/workspace-capability.decorator';
import { SubscriptionBillingService } from '../application/subscription-billing.service';

@Controller('billing')
@Roles('admin')
@RequireWorkspaceCapability('billing')
export class BillingSubscriptionsController {
  constructor(private readonly billingService: SubscriptionBillingService) {}

  @Get('subscription')
  getSubscription() {
    return this.billingService.getCurrentSubscriptionSummary();
  }

  @Post('trial')
  @HttpCode(HttpStatus.OK)
  startTrial(
    @CurrentUser() actor: AuthenticatedUser,
    @Body(new ZodValidationPipe(startTrialRequestSchema)) body: StartTrialRequest,
  ) {
    return this.billingService.startTrial(undefined, body.plan_code, actor.id);
  }

  @Post('checkout')
  @HttpCode(HttpStatus.CREATED)
  checkout(
    @CurrentUser() actor: AuthenticatedUser,
    @Body(new ZodValidationPipe(checkoutRequestSchema)) body: CheckoutRequest,
  ) {
    return this.billingService.checkout(undefined, body, actor.id);
  }

  @Post('add-ons/checkout')
  @HttpCode(HttpStatus.CREATED)
  checkoutAddOn(
    @CurrentUser() actor: AuthenticatedUser,
    @Body(new ZodValidationPipe(purchaseAddOnRequestSchema)) body: PurchaseAddOnRequest,
  ) {
    return this.billingService.checkoutAddOnPack(undefined, body, actor.id);
  }

  @Post('downgrade')
  @HttpCode(HttpStatus.OK)
  scheduleDowngrade(
    @CurrentUser() actor: AuthenticatedUser,
    @Body(new ZodValidationPipe(scheduleDowngradeRequestSchema)) body: ScheduleDowngradeRequest,
  ) {
    return this.billingService.scheduleDowngrade(undefined, body, actor.id);
  }

  @Post('cancel')
  @HttpCode(HttpStatus.OK)
  cancelAtPeriodEnd(@CurrentUser() actor: AuthenticatedUser) {
    return this.billingService.cancelAtPeriodEnd(undefined, actor.id);
  }

  @Post('resubscribe')
  @HttpCode(HttpStatus.OK)
  resubscribe(@CurrentUser() actor: AuthenticatedUser) {
    return this.billingService.resubscribe(undefined, actor.id);
  }

  @Patch('profile')
  updateBillingProfile(
    @Body(new ZodValidationPipe(workspaceBillingProfileSchema)) body: WorkspaceBillingProfile,
  ) {
    return this.billingService.updateBillingProfile(undefined, body);
  }

  @Get('invoices')
  listInvoices() {
    return this.billingService.listWorkspaceInvoices();
  }

  @Get('invoices/:id')
  getInvoice(@Param('id', new ZodValidationPipe(objectIdSchema)) id: string) {
    return this.billingService.getWorkspaceInvoiceDetails(undefined, id);
  }

  @Get('invoices/:id/status')
  getInvoiceStatus(@Param('id', new ZodValidationPipe(objectIdSchema)) id: string) {
    return this.billingService.getWorkspaceInvoiceStatus(undefined, id);
  }
}
