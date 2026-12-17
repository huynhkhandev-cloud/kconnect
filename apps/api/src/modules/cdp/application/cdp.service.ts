import { createHash } from 'node:crypto';
import { Inject, Injectable, Optional } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import type {
  CdpFieldDto,
  CdpIdentityType,
  CreateCdpFieldRequest,
  CreateImportBatchRequest,
  CreateSegmentRequest,
  MergeCustomersRequest,
  ResolveReviewItemRequest,
  UpdateCdpFieldRequest,
  UpdateImportMappingRequest,
  UpsertConsentRequest,
} from '@kconnect/shared';
import type { AuthenticatedUser } from '../../../common/auth/auth-user.types';
import {
  ENTITLEMENT_SERVICE,
  type EntitlementServicePort,
} from '../../../common/billing/entitlement.port';
import { AppError } from '../../../common/errors/app-error.util';
import {
  DOMAIN_EVENTS,
  type AuditRecordEvent,
} from '../../../common/events/domain-events.constants';
import { TenantContext } from '../../../common/tenancy/tenant-context.util';
import { CDP_AI_REPAIR_PORT, type CdpAiRepairPort } from '../domain/cdp-ai-repair.port';
import { normalizeCellByField, parseCsvText } from '../domain/cdp-normalizer.util';
import { evaluateCustomerAgainstSegment } from '../domain/cdp-segment-evaluator.util';
import type {
  CdpCleanRecordEntity,
  CdpConsentEntity,
  CdpCustomerEntity,
  CdpFieldDefinitionEntity,
  CdpImportBatchEntity,
  CdpSegmentEntity,
  CustomerAttributeLineage,
  SilverCellValue,
} from '../domain/cdp.entity';
import { CDP_REPOSITORY, type CdpRepository } from '../domain/cdp.repository';

const UNMERGE_WINDOW_MS = 30 * 24 * 60 * 60 * 1000;
const QUALITY_GATE_CONFIDENCE = 0.9;

export function presentCdpField(entity: CdpFieldDefinitionEntity): CdpFieldDto {
  return {
    id: entity.id,
    workspace_id: entity.workspaceId,
    key: entity.key,
    label: entity.label,
    type: entity.type,
    options: entity.options,
    is_identifier: entity.isIdentifier,
    is_pii: entity.isPii,
    is_filterable: entity.isFilterable,
    required: entity.required,
    normalizer: entity.normalizer,
    deleted_at: entity.deletedAt ? entity.deletedAt.toISOString() : null,
    created_at: entity.createdAt.toISOString(),
    updated_at: entity.updatedAt.toISOString(),
  };
}

function suggestFieldMapping(
  headers: string[],
  fields: CdpFieldDefinitionEntity[],
): Record<string, string | null> {
  const result: Record<string, string | null> = {};
  for (const header of headers) {
    const norm = header.toLowerCase().trim();
    const direct = fields.find((f) => f.key === norm || f.label.toLowerCase() === norm);
    if (direct) {
      result[header] = direct.key;
      continue;
    }
    if (/^(sđt|sdt|phone|điện thoại|dien thoai|mobile)/.test(norm)) {
      result[header] = fields.find((f) => f.type === 'phone')?.key ?? null;
    } else if (/^(email|e-mail|thư điện tử)/.test(norm)) {
      result[header] = fields.find((f) => f.type === 'email')?.key ?? null;
    } else if (/^(họ tên|ho ten|name|tên|full_?name)/.test(norm)) {
      result[header] = fields.find((f) => f.key === 'full_name' || f.key === 'name')?.key ?? null;
    } else {
      result[header] = null;
    }
  }
  return result;
}

function mapFieldTypeToIdentityType(field: CdpFieldDefinitionEntity): CdpIdentityType | null {
  if (!field.isIdentifier) return null;
  if (field.type === 'phone') return 'phone';
  if (field.type === 'email') return 'email';
  if (field.key === 'facebook_psid') return 'facebook_psid';
  if (field.key === 'zalo_user_id') return 'zalo_user_id';
  if (field.key === 'visitor_id') return 'visitor_id';
  return 'external_id';
}

@Injectable()
export class CdpService {
  constructor(
    @Inject(CDP_REPOSITORY)
    private readonly repo: CdpRepository,
    @Inject(CDP_AI_REPAIR_PORT)
    private readonly aiRepair: CdpAiRepairPort,
    private readonly events: EventEmitter2,
    @Optional()
    @Inject(ENTITLEMENT_SERVICE)
    private readonly entitlements?: EntitlementServicePort,
  ) {}

  private requireWorkspaceId(): string {
    return TenantContext.requireWorkspaceId();
  }

  // ---- Dynamic Fields (S9.1) ----

  async listFields(): Promise<CdpFieldDto[]> {
    const workspaceId = this.requireWorkspaceId();
    const fields = await this.repo.listFields(workspaceId, false);
    return fields.map(presentCdpField);
  }

  async createField(actor: AuthenticatedUser, input: CreateCdpFieldRequest): Promise<CdpFieldDto> {
    const workspaceId = this.requireWorkspaceId();
    if (this.entitlements) {
      await this.entitlements.assertWithinLimit('cdp_custom_fields', { delta: 1, workspaceId });
      if (input.is_filterable) {
        await this.entitlements.assertWithinLimit('cdp_filterable_fields', {
          delta: 1,
          workspaceId,
        });
      }
    }

    const existing = await this.repo.findFieldByKey(workspaceId, input.key);
    if (existing && !existing.deletedAt) {
      throw new AppError('business_rule_violated', `CDP field '${input.key}' already exists`);
    }

    const created = await this.repo.createField({
      workspaceId,
      key: input.key,
      label: input.label,
      type: input.type,
      options: input.options,
      isIdentifier: input.is_identifier,
      isPii: input.is_pii,
      isFilterable: input.is_filterable,
      required: input.required,
      normalizer: input.normalizer,
      createdBy: actor.id,
    });

    return presentCdpField(created);
  }

  async updateField(id: string, input: UpdateCdpFieldRequest): Promise<CdpFieldDto> {
    const workspaceId = this.requireWorkspaceId();
    const existing = await this.repo.findFieldById(workspaceId, id);
    if (!existing || existing.deletedAt) {
      throw new AppError('not_found', 'CDP field definition not found');
    }
    if (input.is_filterable && !existing.isFilterable && this.entitlements) {
      await this.entitlements.assertWithinLimit('cdp_filterable_fields', {
        delta: 1,
        workspaceId,
      });
    }
    const updated = await this.repo.updateField(workspaceId, id, {
      label: input.label,
      options: input.options,
      isFilterable: input.is_filterable,
      required: input.required,
    });
    return presentCdpField(updated!);
  }

  async softDeleteField(id: string): Promise<{ deleted: true; restorable_days: number }> {
    const workspaceId = this.requireWorkspaceId();
    const updated = await this.repo.updateField(workspaceId, id, { deletedAt: new Date() });
    if (!updated) {
      throw new AppError('not_found', 'CDP field definition not found');
    }
    return { deleted: true, restorable_days: 30 };
  }

  // ---- Import Wizard & Medallion Pipeline (S9.2, S9.3, S9.5) ----

  async createImportBatch(
    actor: AuthenticatedUser,
    input: CreateImportBatchRequest,
  ): Promise<{
    batch: CdpImportBatchEntity;
    suggested_mapping: Record<string, string | null>;
    preview_rows: Array<Record<string, unknown>>;
  }> {
    const workspaceId = this.requireWorkspaceId();

    let headers: string[];
    let rows: Array<Record<string, unknown>>;

    if (input.csv_text) {
      const parsed = parseCsvText(input.csv_text, input.delimiter);
      headers = parsed.headers;
      rows = parsed.rows;
    } else if (input.rows && input.rows.length > 0) {
      headers = Object.keys(input.rows[0]!);
      rows = input.rows;
    } else {
      throw new AppError('validation_failed', 'Either csv_text or non-empty rows must be provided');
    }

    const fileHash = createHash('sha256')
      .update(input.csv_text ?? JSON.stringify(rows), 'utf8')
      .digest('hex');

    const batch = await this.repo.createImportBatch({
      workspaceId,
      filename: input.filename,
      fileHash,
      sheetName: input.sheet_name,
      headerRowIndex: input.header_row_index,
      headers,
      uploaderId: actor.id,
      totalRows: rows.length,
    });

    // Bronze layer: store raw_records verbatim (append-only)
    await this.repo.insertRawRecords(
      rows.map((cells, idx) => ({
        workspaceId,
        batchId: batch.id,
        sheet: input.sheet_name,
        rowNo: idx + 1,
        cells,
      })),
    );

    const fields = await this.repo.listFields(workspaceId);
    const suggested = suggestFieldMapping(headers, fields);

    return {
      batch,
      suggested_mapping: suggested,
      preview_rows: rows.slice(0, 20),
    };
  }

  async listImportBatches(): Promise<CdpImportBatchEntity[]> {
    const workspaceId = this.requireWorkspaceId();
    return this.repo.listImportBatches(workspaceId);
  }

  async getImportPreview(batchId: string): Promise<{
    batch: CdpImportBatchEntity;
    suggested_mapping: Record<string, string | null>;
    preview_rows: Array<{ row_no: number; cells: Record<string, unknown> }>;
  }> {
    const workspaceId = this.requireWorkspaceId();
    const batch = await this.repo.findImportBatchById(workspaceId, batchId);
    if (!batch) {
      throw new AppError('not_found', 'Import batch not found');
    }
    const [rawRows, fields] = await Promise.all([
      this.repo.listRawRecords(workspaceId, batchId, 20),
      this.repo.listFields(workspaceId),
    ]);
    return {
      batch,
      suggested_mapping: suggestFieldMapping(batch.headers, fields),
      preview_rows: rawRows.map((r) => ({ row_no: r.rowNo, cells: r.cells })),
    };
  }

  async updateImportMapping(
    batchId: string,
    input: UpdateImportMappingRequest,
  ): Promise<CdpImportBatchEntity> {
    const workspaceId = this.requireWorkspaceId();
    const batch = await this.repo.findImportBatchById(workspaceId, batchId);
    if (!batch) {
      throw new AppError('not_found', 'Import batch not found');
    }
    if (input.enable_ai_repair && this.entitlements) {
      await this.entitlements.assertFeature('cdp_ai_cleaning', workspaceId);
    }

    const updated = await this.repo.updateImportBatch(workspaceId, batchId, {
      mapping: input.mapping,
      duplicatePolicy: input.duplicate_policy,
      defaultConsentStatus: input.default_consent_status,
      defaultConsentEvidence: input.default_consent_evidence ?? null,
      tags: input.tags,
      enableAiRepair: input.enable_ai_repair,
      status: 'mapped',
    });
    return updated!;
  }

  async dryRunImport(batchId: string): Promise<{
    counters: CdpImportBatchEntity['counters'];
    sample_issues: Array<{
      row_no: number;
      field: string;
      original: unknown;
      reason: string | null;
    }>;
  }> {
    const workspaceId = this.requireWorkspaceId();
    const batch = await this.repo.findImportBatchById(workspaceId, batchId);
    if (!batch) {
      throw new AppError('not_found', 'Import batch not found');
    }

    const [rawRows, fields] = await Promise.all([
      this.repo.listRawRecords(workspaceId, batchId),
      this.repo.listFields(workspaceId),
    ]);
    const fieldByKey = new Map(fields.map((f) => [f.key, f]));

    const counters: CdpImportBatchEntity['counters'] = {
      total_rows: rawRows.length,
      valid: 0,
      fixed_rule: 0,
      fixed_ai: 0,
      needs_review: 0,
      invalid: 0,
      gold_created: 0,
      gold_updated: 0,
      duplicates_skipped: 0,
    };
    const sampleIssues: Array<{
      row_no: number;
      field: string;
      original: unknown;
      reason: string | null;
    }> = [];

    for (const raw of rawRows) {
      let rowFixed = false;
      let rowInvalid = false;

      for (const [col, targetKey] of Object.entries(batch.mapping)) {
        if (!targetKey) continue;
        const fieldDef = fieldByKey.get(targetKey);
        if (!fieldDef) continue;
        const res = normalizeCellByField({
          raw: raw.cells[col],
          type: fieldDef.type,
          normalizer: fieldDef.normalizer,
          options: fieldDef.options,
          required: fieldDef.required,
        });
        if (res.quality === 'fixed_rule') rowFixed = true;
        if (res.quality === 'invalid') {
          rowInvalid = true;
          if (sampleIssues.length < 25) {
            sampleIssues.push({
              row_no: raw.rowNo,
              field: targetKey,
              original: raw.cells[col],
              reason: res.reason,
            });
          }
        }
      }

      if (rowInvalid) counters.needs_review += 1;
      else if (rowFixed) counters.fixed_rule += 1;
      else counters.valid += 1;
    }

    await this.repo.updateImportBatch(workspaceId, batchId, {
      status: 'dry_run_ready',
      counters,
    });

    return { counters, sample_issues: sampleIssues };
  }

  /**
   * Executes Bronze -> Silver (deterministic + optional AI repair) -> Gold promotion.
   */
  async runImport(actor: AuthenticatedUser, batchId: string): Promise<CdpImportBatchEntity> {
    const workspaceId = this.requireWorkspaceId();
    const batch = await this.repo.findImportBatchById(workspaceId, batchId);
    if (!batch) {
      throw new AppError('not_found', 'Import batch not found');
    }

    const [rawRows, fields] = await Promise.all([
      this.repo.listRawRecords(workspaceId, batchId),
      this.repo.listFields(workspaceId),
    ]);

    if (this.entitlements && rawRows.length > 0) {
      await this.entitlements.consume('import_rows', rawRows.length, {
        workspaceId,
        idempotencyKey: `cdp_import:${batch.id}`,
        refType: 'cdp_import_batch',
        refId: batch.id,
      });
    }

    await this.repo.updateImportBatch(workspaceId, batchId, {
      status: 'running',
      startedAt: new Date(),
    });

    const fieldByKey = new Map(fields.map((f) => [f.key, f]));
    const counters: CdpImportBatchEntity['counters'] = {
      total_rows: rawRows.length,
      valid: 0,
      fixed_rule: 0,
      fixed_ai: 0,
      needs_review: 0,
      invalid: 0,
      gold_created: 0,
      gold_updated: 0,
      duplicates_skipped: 0,
    };

    const silverInputs: Array<{
      rawRecordId: string;
      rowNo: number;
      fields: Record<string, SilverCellValue>;
      hasNeedsReview: boolean;
      promotedCustomerId: string | null;
    }> = [];

    for (const raw of rawRows) {
      const cleanedFields: Record<string, SilverCellValue> = {};
      let rowHasNeedsReview = false;
      let rowFixedRule = false;
      let rowFixedAi = false;

      for (const [col, targetKey] of Object.entries(batch.mapping)) {
        if (!targetKey) continue;
        const fieldDef = fieldByKey.get(targetKey);
        if (!fieldDef) continue;

        let cell = normalizeCellByField({
          raw: raw.cells[col],
          type: fieldDef.type,
          normalizer: fieldDef.normalizer,
          options: fieldDef.options,
          required: fieldDef.required,
        });

        // Stage 5: AI repair ONLY for invalid cells when opted-in
        if (cell.quality === 'invalid' && batch.enableAiRepair && raw.cells[col]) {
          cell = await this.attemptAiCellRepair({
            workspaceId,
            batchId: batch.id,
            rowNo: raw.rowNo,
            targetKey,
            fieldDef,
            rawValue: raw.cells[col],
            fallbackCell: cell,
          });
          if (cell.quality === 'fixed_ai') rowFixedAi = true;
          else rowHasNeedsReview = true;
        } else if (cell.quality === 'invalid') {
          cell = { ...cell, quality: 'needs_review' };
          rowHasNeedsReview = true;
        } else if (cell.quality === 'fixed_rule') {
          rowFixedRule = true;
        }

        cleanedFields[targetKey] = cell;
      }

      if (rowHasNeedsReview) counters.needs_review += 1;
      else if (rowFixedAi) counters.fixed_ai += 1;
      else if (rowFixedRule) counters.fixed_rule += 1;
      else counters.valid += 1;

      silverInputs.push({
        rawRecordId: raw.id,
        rowNo: raw.rowNo,
        fields: cleanedFields,
        hasNeedsReview: rowHasNeedsReview,
        promotedCustomerId: null,
      });
    }

    const silverDocs = await this.repo.replaceCleanRecords(workspaceId, batch.id, silverInputs);

    // Promote eligible Silver records to Gold
    for (const silver of silverDocs) {
      const promoted = await this.promoteSilverToGold({
        workspaceId,
        batch,
        silver,
        fieldByKey,
        actorId: actor.id,
      });
      if (promoted.outcome === 'created') counters.gold_created += 1;
      else if (promoted.outcome === 'updated') counters.gold_updated += 1;
      else if (promoted.outcome === 'skipped') counters.duplicates_skipped += 1;
    }

    const finished = await this.repo.updateImportBatch(workspaceId, batchId, {
      status: 'completed',
      counters,
      finishedAt: new Date(),
    });

    this.events.emit(DOMAIN_EVENTS.AUDIT_RECORD, {
      actorType: 'user',
      actorId: actor.id,
      action: 'cdp.import.completed',
      entityType: 'import_batch',
      entityId: batchId,
      changes: { before: null, after: counters },
    } satisfies AuditRecordEvent);

    return finished!;
  }

  async rollbackImport(
    actor: AuthenticatedUser,
    batchId: string,
  ): Promise<{ rolled_back: true; gold_deleted: number }> {
    const workspaceId = this.requireWorkspaceId();
    const batch = await this.repo.findImportBatchById(workspaceId, batchId);
    if (!batch) {
      throw new AppError('not_found', 'Import batch not found');
    }

    const goldDeleted = await this.repo.deleteCustomersByBatch(workspaceId, batchId);
    await this.repo.updateImportBatch(workspaceId, batchId, {
      status: 'rolled_back',
      rolledBackAt: new Date(),
    });

    this.events.emit(DOMAIN_EVENTS.AUDIT_RECORD, {
      actorType: 'user',
      actorId: actor.id,
      action: 'cdp.import.rolled_back',
      entityType: 'import_batch',
      entityId: batchId,
      changes: { before: { status: batch.status }, after: { status: 'rolled_back', goldDeleted } },
    } satisfies AuditRecordEvent);

    return { rolled_back: true, gold_deleted: goldDeleted };
  }

  async listReviewIssues(batchId: string): Promise<CdpCleanRecordEntity[]> {
    const workspaceId = this.requireWorkspaceId();
    return this.repo.listCleanRecords(workspaceId, batchId, true);
  }

  async resolveReviewItem(
    actor: AuthenticatedUser,
    cleanRecordId: string,
    input: ResolveReviewItemRequest,
  ): Promise<CdpCleanRecordEntity> {
    const workspaceId = this.requireWorkspaceId();
    const silver = await this.repo.findCleanRecordById(workspaceId, cleanRecordId);
    if (!silver) {
      throw new AppError('not_found', 'Silver review record not found');
    }
    const existingCell = silver.fields[input.field_key];
    if (!existingCell) {
      throw new AppError('validation_failed', `Field '${input.field_key}' not present in record`);
    }

    const updatedFields: Record<string, SilverCellValue> = { ...silver.fields };
    if (input.action === 'reject') {
      updatedFields[input.field_key] = {
        ...existingCell,
        value: null,
        quality: 'invalid',
        fixer: 'human',
      };
    } else {
      updatedFields[input.field_key] = {
        ...existingCell,
        value: input.action === 'override' ? (input.override_value ?? null) : existingCell.value,
        quality: 'valid',
        confidence: 1,
        reason: `human_${input.action}`,
        fixer: 'human',
      };
    }

    const stillNeedsReview = Object.values(updatedFields).some((c) => c.quality === 'needs_review');
    const updated = await this.repo.updateCleanRecord(workspaceId, cleanRecordId, {
      fields: updatedFields,
      hasNeedsReview: stillNeedsReview,
    });

    if (!stillNeedsReview && updated && !updated.promotedCustomerId) {
      const batch = await this.repo.findImportBatchById(workspaceId, updated.batchId);
      const fields = await this.repo.listFields(workspaceId);
      if (batch) {
        await this.promoteSilverToGold({
          workspaceId,
          batch,
          silver: updated,
          fieldByKey: new Map(fields.map((f) => [f.key, f])),
          actorId: actor.id,
        });
      }
    }

    return updated!;
  }

  // ---- Gold Customers, Merge/Unmerge, Consents & DSR (S9.6) ----

  async listCustomers(): Promise<CdpCustomerEntity[]> {
    const workspaceId = this.requireWorkspaceId();
    return this.repo.listActiveCustomers(workspaceId);
  }

  async getCustomerProfile(customerId: string): Promise<{
    customer: CdpCustomerEntity;
    identities: Awaited<ReturnType<CdpRepository['listIdentitiesByCustomer']>>;
    consents: CdpConsentEntity[];
  }> {
    const workspaceId = this.requireWorkspaceId();
    const customer = await this.repo.findCustomerById(workspaceId, customerId);
    if (!customer) {
      throw new AppError('not_found', 'Customer not found');
    }
    const [identities, consents] = await Promise.all([
      this.repo.listIdentitiesByCustomer(workspaceId, customerId),
      this.repo.listConsentsByCustomer(workspaceId, customerId),
    ]);
    return { customer, identities, consents };
  }

  async mergeCustomers(
    actor: AuthenticatedUser,
    input: MergeCustomersRequest,
  ): Promise<CdpCustomerEntity> {
    const workspaceId = this.requireWorkspaceId();
    if (input.primary_customer_id === input.secondary_customer_id) {
      throw new AppError('validation_failed', 'Cannot merge a customer into itself');
    }

    const [primary, secondary] = await Promise.all([
      this.repo.findCustomerById(workspaceId, input.primary_customer_id),
      this.repo.findCustomerById(workspaceId, input.secondary_customer_id),
    ]);
    if (!primary || !secondary || primary.status !== 'active' || secondary.status !== 'active') {
      throw new AppError('not_found', 'Both customers must exist and be active');
    }

    const secondaryIdentities = await this.repo.listIdentitiesByCustomer(workspaceId, secondary.id);
    const mergedAttributes = { ...secondary.attributes, ...primary.attributes };
    const mergedLineage = { ...secondary.attributeLineage, ...primary.attributeLineage };
    const mergedTags = Array.from(new Set([...primary.tags, ...secondary.tags]));

    await this.repo.updateCustomer(workspaceId, secondary.id, {
      status: 'merged',
      mergedIntoId: primary.id,
      mergedAt: new Date(),
      mergeSnapshot: {
        primary_before: {
          attributes: primary.attributes,
          tags: primary.tags,
        },
        secondary_identities: secondaryIdentities.map((i) => ({
          type: i.type,
          valueNormalized: i.valueNormalized,
        })),
      },
    });

    await this.repo.reassignIdentities(workspaceId, secondary.id, primary.id);

    const updatedPrimary = await this.repo.updateCustomer(workspaceId, primary.id, {
      attributes: mergedAttributes,
      attributeLineage: mergedLineage,
      tags: mergedTags,
    });

    this.events.emit(DOMAIN_EVENTS.AUDIT_RECORD, {
      actorType: 'user',
      actorId: actor.id,
      action: 'cdp.customer.merged',
      entityType: 'customer',
      entityId: primary.id,
      changes: { before: { secondary_id: secondary.id }, after: { primary_id: primary.id } },
    } satisfies AuditRecordEvent);

    return updatedPrimary!;
  }

  async unmergeCustomer(
    actor: AuthenticatedUser,
    mergedCustomerId: string,
  ): Promise<CdpCustomerEntity> {
    const workspaceId = this.requireWorkspaceId();
    const secondary = await this.repo.findCustomerById(workspaceId, mergedCustomerId);
    if (!secondary || secondary.status !== 'merged' || !secondary.mergedIntoId) {
      throw new AppError('not_found', 'Merged customer not found');
    }
    if (secondary.mergedAt && Date.now() - secondary.mergedAt.getTime() > UNMERGE_WINDOW_MS) {
      throw new AppError('business_rule_violated', 'Unmerge window (30 days) has expired');
    }

    const snapshot = (secondary.mergeSnapshot ?? {}) as {
      secondary_identities?: Array<{ type: CdpIdentityType; valueNormalized: string }>;
    };

    for (const ident of snapshot.secondary_identities ?? []) {
      await this.repo.upsertIdentity({
        workspaceId,
        customerId: secondary.id,
        type: ident.type,
        valueNormalized: ident.valueNormalized,
      });
    }

    const restored = await this.repo.updateCustomer(workspaceId, secondary.id, {
      status: 'active',
      mergedIntoId: null,
      mergedAt: null,
      mergeSnapshot: null,
    });

    this.events.emit(DOMAIN_EVENTS.AUDIT_RECORD, {
      actorType: 'user',
      actorId: actor.id,
      action: 'cdp.customer.unmerged',
      entityType: 'customer',
      entityId: secondary.id,
      changes: { before: { status: 'merged' }, after: { status: 'active' } },
    } satisfies AuditRecordEvent);

    return restored!;
  }

  async upsertConsent(
    actor: AuthenticatedUser,
    customerId: string,
    input: UpsertConsentRequest,
  ): Promise<CdpConsentEntity> {
    const workspaceId = this.requireWorkspaceId();
    const customer = await this.repo.findCustomerById(workspaceId, customerId);
    if (!customer) {
      throw new AppError('not_found', 'Customer not found');
    }
    return this.repo.upsertConsent({
      workspaceId,
      customerId,
      channel: input.channel,
      purpose: input.purpose,
      status: input.status,
      source: input.source,
      evidence: input.evidence ?? null,
      recordedBy: actor.id,
    });
  }

  async listConsents(customerId: string): Promise<CdpConsentEntity[]> {
    const workspaceId = this.requireWorkspaceId();
    return this.repo.listConsentsByCustomer(workspaceId, customerId);
  }

  /**
   * Data Subject Erasure across Gold, Silver, and Bronze (Nghị định 13/2023, docs/23 §6).
   */
  async eraseCustomerAcrossLayers(
    actor: AuthenticatedUser,
    customerId: string,
  ): Promise<{ erased: true; raw_deleted: number; clean_deleted: number }> {
    const workspaceId = this.requireWorkspaceId();
    const customer = await this.repo.findCustomerById(workspaceId, customerId);
    if (!customer) {
      throw new AppError('not_found', 'Customer not found');
    }

    const identities = await this.repo.listIdentitiesByCustomer(workspaceId, customerId);
    const { rawDeleted, cleanDeleted } = await this.repo.purgeCustomerBronzeAndSilver(
      workspaceId,
      customerId,
      identities.map((i) => i.valueNormalized),
    );
    await this.repo.deleteIdentitiesByCustomer(workspaceId, customerId);
    await this.repo.deleteConsentsByCustomer(workspaceId, customerId);
    await this.repo.updateCustomer(workspaceId, customerId, {
      status: 'deleted',
      attributes: {},
      attributeLineage: {},
      tags: [],
    });

    this.events.emit(DOMAIN_EVENTS.AUDIT_RECORD, {
      actorType: 'user',
      actorId: actor.id,
      action: 'cdp.customer.dsr_erased',
      entityType: 'customer',
      entityId: customerId,
      changes: { before: null, after: { rawDeleted, cleanDeleted } },
    } satisfies AuditRecordEvent);

    return { erased: true, raw_deleted: rawDeleted, clean_deleted: cleanDeleted };
  }

  // ---- Segments (S9.7) ----

  async listSegments(): Promise<CdpSegmentEntity[]> {
    const workspaceId = this.requireWorkspaceId();
    return this.repo.listSegments(workspaceId);
  }

  async createSegment(
    actor: AuthenticatedUser,
    input: CreateSegmentRequest,
  ): Promise<CdpSegmentEntity> {
    const workspaceId = this.requireWorkspaceId();
    const matched = await this.evaluateSegmentCustomers(workspaceId, input.match, input.conditions);
    return this.repo.createSegment({
      workspaceId,
      name: input.name,
      description: input.description ?? null,
      mode: input.mode,
      match: input.match,
      conditions: input.conditions,
      staticCustomerIds: input.mode === 'static' ? matched.map((c) => c.id) : [],
      lastCount: matched.length,
      createdBy: actor.id,
    });
  }

  async previewSegment(segmentId: string): Promise<{
    segment: CdpSegmentEntity;
    count: number;
    sample: CdpCustomerEntity[];
    customer_ids: string[];
  }> {
    const workspaceId = this.requireWorkspaceId();
    const segment = await this.repo.findSegmentById(workspaceId, segmentId);
    if (!segment) {
      throw new AppError('not_found', 'Segment not found');
    }

    let matched: CdpCustomerEntity[];
    if (segment.mode === 'static') {
      const all = await this.repo.listActiveCustomers(workspaceId, 2000);
      const idSet = new Set(segment.staticCustomerIds);
      matched = all.filter((c) => idSet.has(c.id));
    } else {
      matched = await this.evaluateSegmentCustomers(workspaceId, segment.match, segment.conditions);
    }

    await this.repo.updateSegmentCount(workspaceId, segment.id, matched.length);
    return {
      segment: { ...segment, lastCount: matched.length },
      count: matched.length,
      sample: matched.slice(0, 20),
      customer_ids: matched.map((c) => c.id),
    };
  }

  private async attemptAiCellRepair(params: {
    workspaceId: string;
    batchId: string;
    rowNo: number;
    targetKey: string;
    fieldDef: CdpFieldDefinitionEntity;
    rawValue: unknown;
    fallbackCell: SilverCellValue;
  }): Promise<SilverCellValue> {
    if (this.entitlements) {
      try {
        await this.entitlements.consume('ai_credits', 1, {
          workspaceId: params.workspaceId,
          idempotencyKey: `cdp_ai_repair:${params.batchId}:${params.rowNo}:${params.targetKey}`,
          refType: 'cdp_ai_repair',
          refId: params.batchId,
        });
      } catch {
        // Out of AI credits -> fall through to human review queue
      }
    }

    const rawText =
      typeof params.rawValue === 'string'
        ? params.rawValue
        : typeof params.rawValue === 'number' || typeof params.rawValue === 'boolean'
          ? String(params.rawValue)
          : JSON.stringify(params.rawValue);

    const aiAttempt = await this.aiRepair.repairCell({
      fieldType: params.fieldDef.type,
      locale: 'vi',
      rawValue: rawText,
    });

    if (aiAttempt.value === null || aiAttempt.confidence < QUALITY_GATE_CONFIDENCE) {
      return {
        ...params.fallbackCell,
        quality: 'needs_review',
        reason: aiAttempt.reason || 'cannot_fix',
      };
    }

    const revalidated = normalizeCellByField({
      raw: aiAttempt.value,
      type: params.fieldDef.type,
      normalizer: params.fieldDef.normalizer,
      options: params.fieldDef.options,
      required: params.fieldDef.required,
    });

    if (revalidated.quality === 'valid' || revalidated.quality === 'fixed_rule') {
      return {
        value: revalidated.value,
        original: params.rawValue,
        quality: 'fixed_ai',
        reason: aiAttempt.reason,
        confidence: aiAttempt.confidence,
        fixer: 'ai',
      };
    }

    return {
      ...params.fallbackCell,
      quality: 'needs_review',
      reason: 'ai_output_failed_revalidation',
    };
  }

  private async evaluateSegmentCustomers(
    workspaceId: string,
    match: 'all' | 'any',
    conditions: CreateSegmentRequest['conditions'],
  ): Promise<CdpCustomerEntity[]> {
    const [customers, allConsents] = await Promise.all([
      this.repo.listActiveCustomers(workspaceId, 2000),
      this.repo.listConsentsByWorkspace(workspaceId),
    ]);
    const consentsByCustomer = new Map<string, CdpConsentEntity[]>();
    for (const c of allConsents) {
      const list = consentsByCustomer.get(c.customerId) ?? [];
      list.push(c);
      consentsByCustomer.set(c.customerId, list);
    }

    return customers.filter((customer) =>
      evaluateCustomerAgainstSegment({
        customer,
        consents: consentsByCustomer.get(customer.id) ?? [],
        match,
        conditions,
      }),
    );
  }

  private async promoteSilverToGold(params: {
    workspaceId: string;
    batch: CdpImportBatchEntity;
    silver: CdpCleanRecordEntity;
    fieldByKey: Map<string, CdpFieldDefinitionEntity>;
    actorId: string;
  }): Promise<{ outcome: 'created' | 'updated' | 'skipped' | 'held' }> {
    const { workspaceId, batch, silver, fieldByKey, actorId } = params;

    // Quality gate: identifier fields must pass >= 0.9 confidence and not be needs_review/invalid
    const identifiers: Array<{ type: CdpIdentityType; value: string }> = [];
    const attrs: Record<string, unknown> = {};
    const lineage: Record<string, CustomerAttributeLineage> = {};
    const nowIso = new Date().toISOString();

    for (const [key, cell] of Object.entries(silver.fields)) {
      const def = fieldByKey.get(key);
      if (!def) continue;

      if (def.isIdentifier) {
        if (
          cell.value === null ||
          cell.quality === 'needs_review' ||
          cell.quality === 'invalid' ||
          cell.confidence < QUALITY_GATE_CONFIDENCE
        ) {
          return { outcome: 'held' };
        }
        const identType = mapFieldTypeToIdentityType(def);
        if (identType) {
          identifiers.push({ type: identType, value: String(cell.value) });
        }
      }

      if (cell.value !== null && cell.quality !== 'invalid') {
        attrs[key] = cell.value;
        lineage[key] = {
          source: `import:${batch.filename}`,
          batchId: batch.id,
          silverRecordId: silver.id,
          updatedAt: nowIso,
        };
      }
    }

    // Identity matching
    let existingCustomer: CdpCustomerEntity | null = null;
    for (const ident of identifiers) {
      const foundIdent = await this.repo.findIdentity(workspaceId, ident.type, ident.value);
      if (foundIdent) {
        existingCustomer = await this.repo.findCustomerById(workspaceId, foundIdent.customerId);
        if (existingCustomer && existingCustomer.status === 'active') break;
      }
    }

    if (existingCustomer) {
      if (batch.duplicatePolicy === 'skip') {
        return { outcome: 'skipped' };
      }
      const nextAttrs = { ...existingCustomer.attributes };
      const nextLineage = { ...existingCustomer.attributeLineage };
      for (const [k, v] of Object.entries(attrs)) {
        if (
          batch.duplicatePolicy === 'update_empty' &&
          nextAttrs[k] !== undefined &&
          nextAttrs[k] !== null
        ) {
          continue;
        }
        nextAttrs[k] = v;
        if (lineage[k]) nextLineage[k] = lineage[k]!;
      }

      await this.repo.updateCustomer(workspaceId, existingCustomer.id, {
        attributes: nextAttrs,
        attributeLineage: nextLineage,
        tags: Array.from(new Set([...existingCustomer.tags, ...batch.tags])),
      });
      for (const ident of identifiers) {
        await this.repo.upsertIdentity({
          workspaceId,
          customerId: existingCustomer.id,
          type: ident.type,
          valueNormalized: ident.value,
        });
      }
      await this.repo.updateCleanRecord(workspaceId, silver.id, {
        promotedCustomerId: existingCustomer.id,
      });
      return { outcome: 'updated' };
    }

    // Create new Gold customer
    if (this.entitlements) {
      await this.entitlements.assertWithinLimit('cdp_records', { delta: 1, workspaceId });
    }
    const created = await this.repo.createCustomer({
      workspaceId,
      attributes: attrs,
      attributeLineage: lineage,
      tags: batch.tags,
      sourceBatchId: batch.id,
    });

    for (const ident of identifiers) {
      await this.repo.upsertIdentity({
        workspaceId,
        customerId: created.id,
        type: ident.type,
        valueNormalized: ident.value,
      });
    }

    if (batch.defaultConsentStatus !== 'unknown') {
      const hasEmail = identifiers.some((i) => i.type === 'email');
      const hasPhone = identifiers.some((i) => i.type === 'phone');
      if (hasEmail) {
        await this.repo.upsertConsent({
          workspaceId,
          customerId: created.id,
          channel: 'email',
          purpose: 'marketing',
          status: batch.defaultConsentStatus,
          source: `import:${batch.id}`,
          evidence: batch.defaultConsentEvidence,
          recordedBy: actorId,
        });
      }
      if (hasPhone) {
        await this.repo.upsertConsent({
          workspaceId,
          customerId: created.id,
          channel: 'zalo_oa',
          purpose: 'marketing',
          status: batch.defaultConsentStatus,
          source: `import:${batch.id}`,
          evidence: batch.defaultConsentEvidence,
          recordedBy: actorId,
        });
      }
    }

    await this.repo.updateCleanRecord(workspaceId, silver.id, { promotedCustomerId: created.id });
    return { outcome: 'created' };
  }
}
