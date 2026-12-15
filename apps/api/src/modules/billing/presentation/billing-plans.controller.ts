import { Controller, Get } from '@nestjs/common';
import type { PublicPlansResponse, UsageSummaryResponse } from '@kconnect/shared';
import { Public, Roles } from '../../../common/auth/auth.decorator';
import { BillingCatalogService } from '../application/billing-catalog.service';
import { EntitlementService } from '../application/entitlement.service';

@Controller()
export class BillingPlansController {
  constructor(
    private readonly catalogService: BillingCatalogService,
    private readonly entitlementService: EntitlementService,
  ) {}

  @Public()
  @Get('plans/public')
  async getPublicPlans(): Promise<PublicPlansResponse> {
    return this.catalogService.getPublicPlans();
  }

  @Get('billing/usage')
  @Roles('admin', 'manager', 'agent')
  async getBillingUsage(): Promise<UsageSummaryResponse> {
    return this.entitlementService.usage();
  }

  @Get('billing/entitlements')
  @Roles('admin', 'manager', 'agent')
  async getEntitlements() {
    const resolved = await this.entitlementService.get();
    return {
      workspace_id: resolved.workspaceId,
      plan_id: resolved.planId,
      plan_code: resolved.planCode,
      plan_name: resolved.planName,
      plan_version: resolved.planVersion,
      subscription_status: resolved.subscriptionStatus,
      is_restricted: resolved.isRestricted,
      values: resolved.values,
      overrides: resolved.overrides,
      override_expires_at: resolved.overrideExpiresAt
        ? resolved.overrideExpiresAt.toISOString()
        : null,
      current_period_start: resolved.currentPeriodStart
        ? resolved.currentPeriodStart.toISOString()
        : null,
      current_period_end: resolved.currentPeriodEnd
        ? resolved.currentPeriodEnd.toISOString()
        : null,
    };
  }
}
