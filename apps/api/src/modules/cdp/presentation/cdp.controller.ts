import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Put,
} from '@nestjs/common';
import {
  createCdpFieldRequestSchema,
  createImportBatchRequestSchema,
  createSegmentRequestSchema,
  mergeCustomersRequestSchema,
  objectIdSchema,
  resolveReviewItemRequestSchema,
  updateCdpFieldRequestSchema,
  updateImportMappingRequestSchema,
  upsertConsentRequestSchema,
  type CdpFieldDto,
  type CreateCdpFieldRequest,
  type CreateImportBatchRequest,
  type CreateSegmentRequest,
  type MergeCustomersRequest,
  type ResolveReviewItemRequest,
  type UpdateCdpFieldRequest,
  type UpdateImportMappingRequest,
  type UpsertConsentRequest,
} from '@kconnect/shared';
import { CurrentUser, Roles } from '../../../common/auth/auth.decorator';
import type { AuthenticatedUser } from '../../../common/auth/auth-user.types';
import { RequiresFeature } from '../../../common/billing/billing.decorator';
import { ZodValidationPipe } from '../../../common/http/zod-validation.pipe';
import { CdpService } from '../application/cdp.service';
import type {
  CdpCleanRecordEntity,
  CdpConsentEntity,
  CdpCustomerEntity,
  CdpImportBatchEntity,
  CdpSegmentEntity,
} from '../domain/cdp.entity';

@Controller()
@RequiresFeature('cdp')
export class CdpController {
  constructor(private readonly cdp: CdpService) {}

  // ---- Dynamic Fields ----

  @Roles('admin', 'manager', 'agent')
  @Get('cdp/fields')
  async listFields(): Promise<{ items: CdpFieldDto[] }> {
    const items = await this.cdp.listFields();
    return { items };
  }

  @Roles('admin')
  @Post('cdp/fields')
  @HttpCode(HttpStatus.CREATED)
  async createField(
    @CurrentUser() actor: AuthenticatedUser,
    @Body(new ZodValidationPipe(createCdpFieldRequestSchema)) body: CreateCdpFieldRequest,
  ): Promise<CdpFieldDto> {
    return this.cdp.createField(actor, body);
  }

  @Roles('admin')
  @Patch('cdp/fields/:id')
  async updateField(
    @Param('id', new ZodValidationPipe(objectIdSchema)) id: string,
    @Body(new ZodValidationPipe(updateCdpFieldRequestSchema)) body: UpdateCdpFieldRequest,
  ): Promise<CdpFieldDto> {
    return this.cdp.updateField(id, body);
  }

  @Roles('admin')
  @Delete('cdp/fields/:id')
  @HttpCode(HttpStatus.OK)
  async deleteField(
    @Param('id', new ZodValidationPipe(objectIdSchema)) id: string,
  ): Promise<{ deleted: true; restorable_days: number }> {
    return this.cdp.softDeleteField(id);
  }

  // ---- Import Wizard & Review Queue ----

  @Roles('admin', 'manager')
  @Get('cdp/imports')
  async listImports(): Promise<{ items: CdpImportBatchEntity[] }> {
    const items = await this.cdp.listImportBatches();
    return { items };
  }

  @Roles('admin', 'manager')
  @Post('cdp/imports')
  @HttpCode(HttpStatus.CREATED)
  async createImport(
    @CurrentUser() actor: AuthenticatedUser,
    @Body(new ZodValidationPipe(createImportBatchRequestSchema)) body: CreateImportBatchRequest,
  ): Promise<Awaited<ReturnType<CdpService['createImportBatch']>>> {
    return this.cdp.createImportBatch(actor, body);
  }

  @Roles('admin', 'manager')
  @Get('cdp/imports/:id/preview')
  async getImportPreview(
    @Param('id', new ZodValidationPipe(objectIdSchema)) id: string,
  ): Promise<Awaited<ReturnType<CdpService['getImportPreview']>>> {
    return this.cdp.getImportPreview(id);
  }

  @Roles('admin', 'manager')
  @Put('cdp/imports/:id/mapping')
  async updateImportMapping(
    @Param('id', new ZodValidationPipe(objectIdSchema)) id: string,
    @Body(new ZodValidationPipe(updateImportMappingRequestSchema))
    body: UpdateImportMappingRequest,
  ): Promise<CdpImportBatchEntity> {
    return this.cdp.updateImportMapping(id, body);
  }

  @Roles('admin', 'manager')
  @Post('cdp/imports/:id/dry-run')
  @HttpCode(HttpStatus.OK)
  async dryRunImport(
    @Param('id', new ZodValidationPipe(objectIdSchema)) id: string,
  ): Promise<Awaited<ReturnType<CdpService['dryRunImport']>>> {
    return this.cdp.dryRunImport(id);
  }

  @Roles('admin', 'manager')
  @Post('cdp/imports/:id/run')
  @HttpCode(HttpStatus.OK)
  async runImport(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id', new ZodValidationPipe(objectIdSchema)) id: string,
  ): Promise<CdpImportBatchEntity> {
    return this.cdp.runImport(actor, id);
  }

  @Roles('admin')
  @Post('cdp/imports/:id/rollback')
  @HttpCode(HttpStatus.OK)
  async rollbackImport(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id', new ZodValidationPipe(objectIdSchema)) id: string,
  ): Promise<{ rolled_back: true; gold_deleted: number }> {
    return this.cdp.rollbackImport(actor, id);
  }

  @Roles('admin', 'manager')
  @Get('cdp/imports/:id/issues')
  async listImportIssues(
    @Param('id', new ZodValidationPipe(objectIdSchema)) id: string,
  ): Promise<{ items: CdpCleanRecordEntity[] }> {
    const items = await this.cdp.listReviewIssues(id);
    return { items };
  }

  @Roles('admin', 'manager')
  @Post('cdp/review/:id/resolve')
  @HttpCode(HttpStatus.OK)
  async resolveReview(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id', new ZodValidationPipe(objectIdSchema)) id: string,
    @Body(new ZodValidationPipe(resolveReviewItemRequestSchema)) body: ResolveReviewItemRequest,
  ): Promise<CdpCleanRecordEntity> {
    return this.cdp.resolveReviewItem(actor, id, body);
  }

  // ---- Gold Customers, Merge/Unmerge, Consents & DSR ----

  @Roles('admin', 'manager', 'agent')
  @Get('customers')
  async listCustomers(): Promise<{ items: CdpCustomerEntity[] }> {
    const items = await this.cdp.listCustomers();
    return { items };
  }

  @Roles('admin', 'manager', 'agent')
  @Get('customers/:id')
  async getCustomer(
    @Param('id', new ZodValidationPipe(objectIdSchema)) id: string,
  ): Promise<Awaited<ReturnType<CdpService['getCustomerProfile']>>> {
    return this.cdp.getCustomerProfile(id);
  }

  @Roles('admin', 'manager')
  @Post('customers/merge')
  @HttpCode(HttpStatus.OK)
  async mergeCustomers(
    @CurrentUser() actor: AuthenticatedUser,
    @Body(new ZodValidationPipe(mergeCustomersRequestSchema)) body: MergeCustomersRequest,
  ): Promise<CdpCustomerEntity> {
    return this.cdp.mergeCustomers(actor, body);
  }

  @Roles('admin', 'manager')
  @Post('customers/:id/unmerge')
  @HttpCode(HttpStatus.OK)
  async unmergeCustomer(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id', new ZodValidationPipe(objectIdSchema)) id: string,
  ): Promise<CdpCustomerEntity> {
    return this.cdp.unmergeCustomer(actor, id);
  }

  @Roles('admin', 'manager', 'agent')
  @Get('customers/:id/consents')
  async listConsents(
    @Param('id', new ZodValidationPipe(objectIdSchema)) id: string,
  ): Promise<{ items: CdpConsentEntity[] }> {
    const items = await this.cdp.listConsents(id);
    return { items };
  }

  @Roles('admin', 'manager')
  @Put('customers/:id/consents')
  async upsertConsent(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id', new ZodValidationPipe(objectIdSchema)) id: string,
    @Body(new ZodValidationPipe(upsertConsentRequestSchema)) body: UpsertConsentRequest,
  ): Promise<CdpConsentEntity> {
    return this.cdp.upsertConsent(actor, id, body);
  }

  @Roles('admin')
  @Delete('customers/:id/dsr-erase')
  @HttpCode(HttpStatus.OK)
  async eraseCustomer(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id', new ZodValidationPipe(objectIdSchema)) id: string,
  ): Promise<{ erased: true; raw_deleted: number; clean_deleted: number }> {
    return this.cdp.eraseCustomerAcrossLayers(actor, id);
  }

  // ---- Segments ----

  @Roles('admin', 'manager', 'agent')
  @Get('segments')
  async listSegments(): Promise<{ items: CdpSegmentEntity[] }> {
    const items = await this.cdp.listSegments();
    return { items };
  }

  @Roles('admin', 'manager')
  @Post('segments')
  @HttpCode(HttpStatus.CREATED)
  async createSegment(
    @CurrentUser() actor: AuthenticatedUser,
    @Body(new ZodValidationPipe(createSegmentRequestSchema)) body: CreateSegmentRequest,
  ): Promise<CdpSegmentEntity> {
    return this.cdp.createSegment(actor, body);
  }

  @Roles('admin', 'manager', 'agent')
  @Post('segments/:id/preview')
  @HttpCode(HttpStatus.OK)
  async previewSegment(
    @Param('id', new ZodValidationPipe(objectIdSchema)) id: string,
  ): Promise<Awaited<ReturnType<CdpService['previewSegment']>>> {
    return this.cdp.previewSegment(id);
  }
}
