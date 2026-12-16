import { Body, Controller, Get, HttpCode, Param, Post, Put, Req, UseGuards } from '@nestjs/common';
import type { z } from 'zod';
import { ZodValidationPipe } from '../../../common/http/zod-validation.pipe';
import { SkipTenantGuard } from '../../../common/tenancy/workspace-capability.decorator';
import {
  BillingCatalogService,
  presentFeature,
  presentPlan,
  presentAddOnPack,
} from '../../billing';
import { AdminCatalogService } from '../application/admin-catalog.service';
import { PlatformAccess, PlatformGuard, type AdminRequest } from './platform.guard';
import { id, reasonBody } from './platform.dto';
import {
  featureBody,
  planCreate,
  planUpdate,
  priceBody,
  migrateBody,
  packBody,
} from './admin-catalog.dto';

@Controller('admin')
@SkipTenantGuard()
@UseGuards(PlatformGuard)
@PlatformAccess(['super_admin'])
export class AdminCatalogController {
  constructor(
    private readonly catalog: BillingCatalogService,
    private readonly admin: AdminCatalogService,
  ) {}

  @Get('features')
  @PlatformAccess(['super_admin', 'support', 'finance'])
  async features() {
    return (await this.catalog.listAllFeatures()).map(presentFeature);
  }

  @Post('features')
  @HttpCode(200)
  feature(
    @Req() req: AdminRequest,
    @Body(new ZodValidationPipe(featureBody)) body: z.infer<typeof featureBody>,
  ) {
    return this.admin.feature(req.actor, body);
  }

  @Get('plans')
  @PlatformAccess(['super_admin', 'support', 'finance'])
  async plans() {
    return (await this.catalog.listAllPlans()).map(({ plan, prices }) => ({
      ...presentPlan(plan, prices),
      version_history: plan.versionHistory.map((entry) => ({
        version: entry.version,
        saved_at: entry.savedAt,
        entitlements: entry.entitlements,
      })),
    }));
  }

  @Post('plans')
  @HttpCode(200)
  create(
    @Req() req: AdminRequest,
    @Body(new ZodValidationPipe(planCreate)) body: z.infer<typeof planCreate>,
  ) {
    return this.admin.create(req.actor, body);
  }

  @Put('plans/:id')
  update(
    @Req() req: AdminRequest,
    @Param('id', new ZodValidationPipe(id)) planId: string,
    @Body(new ZodValidationPipe(planUpdate)) body: z.infer<typeof planUpdate>,
  ) {
    return this.admin.update(req.actor, planId, body);
  }

  @Post('plans/:id/publish')
  @HttpCode(200)
  publish(
    @Req() req: AdminRequest,
    @Param('id', new ZodValidationPipe(id)) planId: string,
    @Body(new ZodValidationPipe(reasonBody)) body: z.infer<typeof reasonBody>,
  ) {
    return this.admin.transition(req.actor, planId, 'publish', body.reason);
  }

  @Post('plans/:id/archive')
  @HttpCode(200)
  archive(
    @Req() req: AdminRequest,
    @Param('id', new ZodValidationPipe(id)) planId: string,
    @Body(new ZodValidationPipe(reasonBody)) body: z.infer<typeof reasonBody>,
  ) {
    return this.admin.transition(req.actor, planId, 'archive', body.reason);
  }

  @Post('plans/:id/prices')
  @HttpCode(200)
  price(
    @Req() req: AdminRequest,
    @Param('id', new ZodValidationPipe(id)) planId: string,
    @Body(new ZodValidationPipe(priceBody)) body: z.infer<typeof priceBody>,
  ) {
    return this.admin.price(req.actor, planId, body);
  }

  @Post('plans/:id/migrate-subscribers')
  @HttpCode(200)
  migrate(
    @Req() req: AdminRequest,
    @Param('id', new ZodValidationPipe(id)) planId: string,
    @Body(new ZodValidationPipe(migrateBody)) body: z.infer<typeof migrateBody>,
  ) {
    return this.admin.migrate(req.actor, planId, body);
  }

  @Get('add-on-packs')
  @PlatformAccess(['super_admin', 'support', 'finance'])
  async packs() {
    return (await this.catalog.listAddOnPacks(false)).map(presentAddOnPack);
  }

  @Post('add-on-packs')
  @HttpCode(200)
  createPack(
    @Req() req: AdminRequest,
    @Body(new ZodValidationPipe(packBody)) body: z.infer<typeof packBody>,
  ) {
    return this.admin.pack(req.actor, body);
  }

  @Put('add-on-packs/:id')
  updatePack(
    @Req() req: AdminRequest,
    @Param('id', new ZodValidationPipe(id)) packId: string,
    @Body(new ZodValidationPipe(packBody)) body: z.infer<typeof packBody>,
  ) {
    return this.admin.pack(req.actor, body, packId);
  }
}
