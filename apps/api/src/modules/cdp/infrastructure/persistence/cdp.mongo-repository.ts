import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types, trusted } from 'mongoose';
import type {
  CdpConsentChannel,
  CdpConsentPurpose,
  CdpConsentStatus,
  CdpFieldType,
  CdpIdentityType,
  CdpNormalizer,
  SegmentCondition,
} from '@kconnect/shared';
import type {
  CdpCleanRecordEntity,
  CdpConsentEntity,
  CdpCustomerEntity,
  CdpCustomerIdentityEntity,
  CdpFieldDefinitionEntity,
  CdpImportBatchEntity,
  CdpRawRecordEntity,
  CdpSegmentEntity,
  CustomerAttributeLineage,
  SilverCellValue,
} from '../../domain/cdp.entity';
import type { CdpRepository } from '../../domain/cdp.repository';
import {
  CdpCleanRecordSchemaModel,
  CdpConsentSchemaModel,
  CdpCustomerIdentitySchemaModel,
  CdpCustomerSchemaModel,
  CdpFieldDefSchemaModel,
  CdpImportBatchSchemaModel,
  CdpRawRecordSchemaModel,
  CdpSegmentSchemaModel,
  type CdpCleanRecordDocument,
  type CdpConsentDocument,
  type CdpCustomerDocument,
  type CdpCustomerIdentityDocument,
  type CdpFieldDefDocument,
  type CdpImportBatchDocument,
  type CdpRawRecordDocument,
  type CdpSegmentDocument,
} from '../schemas/cdp.schema';

const EMPTY_COUNTERS: CdpImportBatchEntity['counters'] = {
  total_rows: 0,
  valid: 0,
  fixed_rule: 0,
  fixed_ai: 0,
  needs_review: 0,
  invalid: 0,
  gold_created: 0,
  gold_updated: 0,
  duplicates_skipped: 0,
};

function toFieldEntity(doc: CdpFieldDefDocument): CdpFieldDefinitionEntity {
  return {
    id: doc._id.toString(),
    workspaceId: doc.workspace_id.toString(),
    key: doc.key,
    label: doc.label,
    type: doc.type,
    options: doc.options ?? [],
    isIdentifier: doc.is_identifier,
    isPii: doc.is_pii,
    isFilterable: doc.is_filterable,
    required: doc.required,
    normalizer: doc.normalizer,
    createdBy: doc.created_by ? doc.created_by.toString() : null,
    deletedAt: doc.deleted_at,
    createdAt: doc.created_at,
    updatedAt: doc.updated_at,
    version: doc.version,
  };
}

function toBatchEntity(doc: CdpImportBatchDocument): CdpImportBatchEntity {
  return {
    id: doc._id.toString(),
    workspaceId: doc.workspace_id.toString(),
    filename: doc.filename,
    fileHash: doc.file_hash,
    sheetName: doc.sheet_name,
    headerRowIndex: doc.header_row_index,
    headers: doc.headers ?? [],
    mapping: doc.mapping ?? {},
    duplicatePolicy: doc.duplicate_policy,
    defaultConsentStatus: doc.default_consent_status,
    defaultConsentEvidence: doc.default_consent_evidence,
    tags: doc.tags ?? [],
    enableAiRepair: doc.enable_ai_repair,
    status: doc.status,
    counters: { ...EMPTY_COUNTERS, ...(doc.counters as Partial<CdpImportBatchEntity['counters']>) },
    uploaderId: doc.uploader_id ? doc.uploader_id.toString() : null,
    startedAt: doc.started_at,
    finishedAt: doc.finished_at,
    rolledBackAt: doc.rolled_back_at,
    createdAt: doc.created_at,
    updatedAt: doc.updated_at,
    version: doc.version,
  };
}

function toRawEntity(doc: CdpRawRecordDocument): CdpRawRecordEntity {
  return {
    id: doc._id.toString(),
    workspaceId: doc.workspace_id.toString(),
    batchId: doc.batch_id.toString(),
    sheet: doc.sheet,
    rowNo: doc.row_no,
    cells: doc.cells ?? {},
    createdAt: doc.created_at,
  };
}

function toCleanEntity(doc: CdpCleanRecordDocument): CdpCleanRecordEntity {
  return {
    id: doc._id.toString(),
    workspaceId: doc.workspace_id.toString(),
    batchId: doc.batch_id.toString(),
    rawRecordId: doc.raw_record_id.toString(),
    rowNo: doc.row_no,
    fields: doc.fields ?? {},
    hasNeedsReview: doc.has_needs_review,
    promotedCustomerId: doc.promoted_customer_id ? doc.promoted_customer_id.toString() : null,
    createdAt: doc.created_at,
    updatedAt: doc.updated_at,
    version: doc.version,
  };
}

function toCustomerEntity(doc: CdpCustomerDocument): CdpCustomerEntity {
  return {
    id: doc._id.toString(),
    workspaceId: doc.workspace_id.toString(),
    status: doc.status,
    mergedIntoId: doc.merged_into_id ? doc.merged_into_id.toString() : null,
    attributes: doc.attributes ?? {},
    attributeLineage: doc.attribute_lineage ?? {},
    tags: doc.tags ?? [],
    sourceBatchId: doc.source_batch_id ? doc.source_batch_id.toString() : null,
    mergeSnapshot: doc.merge_snapshot ?? null,
    mergedAt: doc.merged_at,
    createdAt: doc.created_at,
    updatedAt: doc.updated_at,
    version: doc.version,
  };
}

function toIdentityEntity(doc: CdpCustomerIdentityDocument): CdpCustomerIdentityEntity {
  return {
    id: doc._id.toString(),
    workspaceId: doc.workspace_id.toString(),
    customerId: doc.customer_id.toString(),
    type: doc.type,
    valueNormalized: doc.value_normalized,
    createdAt: doc.created_at,
  };
}

function toConsentEntity(doc: CdpConsentDocument): CdpConsentEntity {
  return {
    id: doc._id.toString(),
    workspaceId: doc.workspace_id.toString(),
    customerId: doc.customer_id.toString(),
    channel: doc.channel,
    purpose: doc.purpose,
    status: doc.status,
    source: doc.source,
    evidence: doc.evidence,
    recordedBy: doc.recorded_by ? doc.recorded_by.toString() : null,
    recordedAt: doc.recorded_at,
    createdAt: doc.created_at,
    updatedAt: doc.updated_at,
    version: doc.version,
  };
}

function toSegmentEntity(doc: CdpSegmentDocument): CdpSegmentEntity {
  return {
    id: doc._id.toString(),
    workspaceId: doc.workspace_id.toString(),
    name: doc.name,
    description: doc.description,
    mode: doc.mode,
    match: doc.match,
    conditions: doc.conditions ?? [],
    staticCustomerIds: (doc.static_customer_ids ?? []).map((id) => id.toString()),
    lastCount: doc.last_count ?? 0,
    createdBy: doc.created_by ? doc.created_by.toString() : null,
    createdAt: doc.created_at,
    updatedAt: doc.updated_at,
    version: doc.version,
  };
}

@Injectable()
export class CdpMongoRepository implements CdpRepository {
  constructor(
    @InjectModel(CdpFieldDefSchemaModel.name)
    private readonly fieldModel: Model<CdpFieldDefDocument>,
    @InjectModel(CdpImportBatchSchemaModel.name)
    private readonly batchModel: Model<CdpImportBatchDocument>,
    @InjectModel(CdpRawRecordSchemaModel.name)
    private readonly rawModel: Model<CdpRawRecordDocument>,
    @InjectModel(CdpCleanRecordSchemaModel.name)
    private readonly cleanModel: Model<CdpCleanRecordDocument>,
    @InjectModel(CdpCustomerSchemaModel.name)
    private readonly customerModel: Model<CdpCustomerDocument>,
    @InjectModel(CdpCustomerIdentitySchemaModel.name)
    private readonly identityModel: Model<CdpCustomerIdentityDocument>,
    @InjectModel(CdpConsentSchemaModel.name)
    private readonly consentModel: Model<CdpConsentDocument>,
    @InjectModel(CdpSegmentSchemaModel.name)
    private readonly segmentModel: Model<CdpSegmentDocument>,
  ) {}

  async createField(input: {
    workspaceId: string;
    key: string;
    label: string;
    type: CdpFieldType;
    options: string[];
    isIdentifier: boolean;
    isPii: boolean;
    isFilterable: boolean;
    required: boolean;
    normalizer: CdpNormalizer;
    createdBy: string | null;
  }): Promise<CdpFieldDefinitionEntity> {
    const created = await this.fieldModel.create({
      workspace_id: new Types.ObjectId(input.workspaceId),
      key: input.key,
      label: input.label,
      type: input.type,
      options: input.options,
      is_identifier: input.isIdentifier,
      is_pii: input.isPii,
      is_filterable: input.isFilterable,
      required: input.required,
      normalizer: input.normalizer,
      created_by: input.createdBy ? new Types.ObjectId(input.createdBy) : null,
      deleted_at: null,
    });
    return toFieldEntity(created);
  }

  async listFields(
    workspaceId: string,
    includeDeleted = false,
  ): Promise<CdpFieldDefinitionEntity[]> {
    const query: Record<string, unknown> = { workspace_id: new Types.ObjectId(workspaceId) };
    if (!includeDeleted) query.deleted_at = null;
    const docs = await this.fieldModel.find(query).sort({ created_at: 1 }).exec();
    return docs.map(toFieldEntity);
  }

  async findFieldById(workspaceId: string, id: string): Promise<CdpFieldDefinitionEntity | null> {
    if (!Types.ObjectId.isValid(id)) return null;
    const doc = await this.fieldModel
      .findOne({ _id: new Types.ObjectId(id), workspace_id: new Types.ObjectId(workspaceId) })
      .exec();
    return doc ? toFieldEntity(doc) : null;
  }

  async findFieldByKey(workspaceId: string, key: string): Promise<CdpFieldDefinitionEntity | null> {
    const doc = await this.fieldModel
      .findOne({ workspace_id: new Types.ObjectId(workspaceId), key })
      .exec();
    return doc ? toFieldEntity(doc) : null;
  }

  async updateField(
    workspaceId: string,
    id: string,
    patch: {
      label?: string;
      options?: string[];
      isFilterable?: boolean;
      required?: boolean;
      deletedAt?: Date | null;
    },
  ): Promise<CdpFieldDefinitionEntity | null> {
    if (!Types.ObjectId.isValid(id)) return null;
    const set: Record<string, unknown> = {};
    if (patch.label !== undefined) set.label = patch.label;
    if (patch.options !== undefined) set.options = patch.options;
    if (patch.isFilterable !== undefined) set.is_filterable = patch.isFilterable;
    if (patch.required !== undefined) set.required = patch.required;
    if (patch.deletedAt !== undefined) set.deleted_at = patch.deletedAt;

    const updated = await this.fieldModel
      .findOneAndUpdate(
        { _id: new Types.ObjectId(id), workspace_id: new Types.ObjectId(workspaceId) },
        { $set: set },
        { returnDocument: 'after' },
      )
      .exec();
    return updated ? toFieldEntity(updated) : null;
  }

  async createImportBatch(input: {
    workspaceId: string;
    filename: string;
    fileHash: string;
    sheetName: string;
    headerRowIndex: number;
    headers: string[];
    uploaderId: string | null;
    totalRows: number;
  }): Promise<CdpImportBatchEntity> {
    const created = await this.batchModel.create({
      workspace_id: new Types.ObjectId(input.workspaceId),
      filename: input.filename,
      file_hash: input.fileHash,
      sheet_name: input.sheetName,
      header_row_index: input.headerRowIndex,
      headers: input.headers,
      uploader_id: input.uploaderId ? new Types.ObjectId(input.uploaderId) : null,
      status: 'uploaded',
      counters: { ...EMPTY_COUNTERS, total_rows: input.totalRows },
    });
    return toBatchEntity(created);
  }

  async findImportBatchById(workspaceId: string, id: string): Promise<CdpImportBatchEntity | null> {
    if (!Types.ObjectId.isValid(id)) return null;
    const doc = await this.batchModel
      .findOne({ _id: new Types.ObjectId(id), workspace_id: new Types.ObjectId(workspaceId) })
      .exec();
    return doc ? toBatchEntity(doc) : null;
  }

  async listImportBatches(workspaceId: string): Promise<CdpImportBatchEntity[]> {
    const docs = await this.batchModel
      .find({ workspace_id: new Types.ObjectId(workspaceId) })
      .sort({ created_at: -1 })
      .limit(50)
      .exec();
    return docs.map(toBatchEntity);
  }

  async updateImportBatch(
    workspaceId: string,
    id: string,
    patch: Parameters<CdpRepository['updateImportBatch']>[2],
  ): Promise<CdpImportBatchEntity | null> {
    if (!Types.ObjectId.isValid(id)) return null;
    const set: Record<string, unknown> = {};
    if (patch.mapping !== undefined) set.mapping = patch.mapping;
    if (patch.duplicatePolicy !== undefined) set.duplicate_policy = patch.duplicatePolicy;
    if (patch.defaultConsentStatus !== undefined)
      set.default_consent_status = patch.defaultConsentStatus;
    if (patch.defaultConsentEvidence !== undefined)
      set.default_consent_evidence = patch.defaultConsentEvidence;
    if (patch.tags !== undefined) set.tags = patch.tags;
    if (patch.enableAiRepair !== undefined) set.enable_ai_repair = patch.enableAiRepair;
    if (patch.status !== undefined) set.status = patch.status;
    if (patch.counters !== undefined) set.counters = patch.counters;
    if (patch.startedAt !== undefined) set.started_at = patch.startedAt;
    if (patch.finishedAt !== undefined) set.finished_at = patch.finishedAt;
    if (patch.rolledBackAt !== undefined) set.rolled_back_at = patch.rolledBackAt;

    const updated = await this.batchModel
      .findOneAndUpdate(
        { _id: new Types.ObjectId(id), workspace_id: new Types.ObjectId(workspaceId) },
        { $set: set },
        { returnDocument: 'after' },
      )
      .exec();
    return updated ? toBatchEntity(updated) : null;
  }

  async insertRawRecords(
    records: Array<{
      workspaceId: string;
      batchId: string;
      sheet: string;
      rowNo: number;
      cells: Record<string, unknown>;
    }>,
  ): Promise<CdpRawRecordEntity[]> {
    if (records.length === 0) return [];
    const inserted = await this.rawModel.insertMany(
      records.map((r) => ({
        workspace_id: new Types.ObjectId(r.workspaceId),
        batch_id: new Types.ObjectId(r.batchId),
        sheet: r.sheet,
        row_no: r.rowNo,
        cells: r.cells,
      })),
    );
    return inserted.map((d) => toRawEntity(d as unknown as CdpRawRecordDocument));
  }

  async listRawRecords(
    workspaceId: string,
    batchId: string,
    limit = 5000,
  ): Promise<CdpRawRecordEntity[]> {
    if (!Types.ObjectId.isValid(batchId)) return [];
    const docs = await this.rawModel
      .find({
        workspace_id: new Types.ObjectId(workspaceId),
        batch_id: new Types.ObjectId(batchId),
      })
      .sort({ row_no: 1 })
      .limit(limit)
      .exec();
    return docs.map(toRawEntity);
  }

  async deleteRawRecordsByBatch(workspaceId: string, batchId: string): Promise<number> {
    if (!Types.ObjectId.isValid(batchId)) return 0;
    const res = await this.rawModel
      .deleteMany({
        workspace_id: new Types.ObjectId(workspaceId),
        batch_id: new Types.ObjectId(batchId),
      })
      .exec();
    return res.deletedCount;
  }

  async replaceCleanRecords(
    workspaceId: string,
    batchId: string,
    records: Array<{
      rawRecordId: string;
      rowNo: number;
      fields: Record<string, SilverCellValue>;
      hasNeedsReview: boolean;
      promotedCustomerId?: string | null;
    }>,
  ): Promise<CdpCleanRecordEntity[]> {
    const wsOid = new Types.ObjectId(workspaceId);
    const batchOid = new Types.ObjectId(batchId);
    await this.cleanModel.deleteMany({ workspace_id: wsOid, batch_id: batchOid }).exec();
    if (records.length === 0) return [];
    const inserted = await this.cleanModel.insertMany(
      records.map((r) => ({
        workspace_id: wsOid,
        batch_id: batchOid,
        raw_record_id: new Types.ObjectId(r.rawRecordId),
        row_no: r.rowNo,
        fields: r.fields,
        has_needs_review: r.hasNeedsReview,
        promoted_customer_id: r.promotedCustomerId
          ? new Types.ObjectId(r.promotedCustomerId)
          : null,
      })),
    );
    return inserted.map((d) => toCleanEntity(d as unknown as CdpCleanRecordDocument));
  }

  async listCleanRecords(
    workspaceId: string,
    batchId: string,
    onlyNeedsReview = false,
  ): Promise<CdpCleanRecordEntity[]> {
    if (!Types.ObjectId.isValid(batchId)) return [];
    const query: Record<string, unknown> = {
      workspace_id: new Types.ObjectId(workspaceId),
      batch_id: new Types.ObjectId(batchId),
    };
    if (onlyNeedsReview) query.has_needs_review = true;
    const docs = await this.cleanModel.find(query).sort({ row_no: 1 }).limit(1000).exec();
    return docs.map(toCleanEntity);
  }

  async findCleanRecordById(workspaceId: string, id: string): Promise<CdpCleanRecordEntity | null> {
    if (!Types.ObjectId.isValid(id)) return null;
    const doc = await this.cleanModel
      .findOne({ _id: new Types.ObjectId(id), workspace_id: new Types.ObjectId(workspaceId) })
      .exec();
    return doc ? toCleanEntity(doc) : null;
  }

  async updateCleanRecord(
    workspaceId: string,
    id: string,
    patch: {
      fields?: Record<string, SilverCellValue>;
      hasNeedsReview?: boolean;
      promotedCustomerId?: string | null;
    },
  ): Promise<CdpCleanRecordEntity | null> {
    if (!Types.ObjectId.isValid(id)) return null;
    const set: Record<string, unknown> = {};
    if (patch.fields !== undefined) set.fields = patch.fields;
    if (patch.hasNeedsReview !== undefined) set.has_needs_review = patch.hasNeedsReview;
    if (patch.promotedCustomerId !== undefined) {
      set.promoted_customer_id = patch.promotedCustomerId
        ? new Types.ObjectId(patch.promotedCustomerId)
        : null;
    }
    const updated = await this.cleanModel
      .findOneAndUpdate(
        { _id: new Types.ObjectId(id), workspace_id: new Types.ObjectId(workspaceId) },
        { $set: set },
        { returnDocument: 'after' },
      )
      .exec();
    return updated ? toCleanEntity(updated) : null;
  }

  async createCustomer(input: {
    workspaceId: string;
    attributes: Record<string, unknown>;
    attributeLineage: Record<string, CustomerAttributeLineage>;
    tags: string[];
    sourceBatchId: string | null;
  }): Promise<CdpCustomerEntity> {
    const created = await this.customerModel.create({
      workspace_id: new Types.ObjectId(input.workspaceId),
      status: 'active',
      attributes: input.attributes,
      attribute_lineage: input.attributeLineage,
      tags: input.tags,
      source_batch_id: input.sourceBatchId ? new Types.ObjectId(input.sourceBatchId) : null,
    });
    return toCustomerEntity(created);
  }

  async findCustomerById(workspaceId: string, id: string): Promise<CdpCustomerEntity | null> {
    if (!Types.ObjectId.isValid(id)) return null;
    const doc = await this.customerModel
      .findOne({ _id: new Types.ObjectId(id), workspace_id: new Types.ObjectId(workspaceId) })
      .exec();
    return doc ? toCustomerEntity(doc) : null;
  }

  async listActiveCustomers(workspaceId: string, limit = 500): Promise<CdpCustomerEntity[]> {
    const docs = await this.customerModel
      .find({ workspace_id: new Types.ObjectId(workspaceId), status: 'active' })
      .sort({ created_at: -1 })
      .limit(limit)
      .exec();
    return docs.map(toCustomerEntity);
  }

  async updateCustomer(
    workspaceId: string,
    id: string,
    patch: Parameters<CdpRepository['updateCustomer']>[2],
  ): Promise<CdpCustomerEntity | null> {
    if (!Types.ObjectId.isValid(id)) return null;
    const set: Record<string, unknown> = {};
    if (patch.status !== undefined) set.status = patch.status;
    if (patch.mergedIntoId !== undefined) {
      set.merged_into_id = patch.mergedIntoId ? new Types.ObjectId(patch.mergedIntoId) : null;
    }
    if (patch.attributes !== undefined) set.attributes = patch.attributes;
    if (patch.attributeLineage !== undefined) set.attribute_lineage = patch.attributeLineage;
    if (patch.tags !== undefined) set.tags = patch.tags;
    if (patch.mergeSnapshot !== undefined) set.merge_snapshot = patch.mergeSnapshot;
    if (patch.mergedAt !== undefined) set.merged_at = patch.mergedAt;

    const updated = await this.customerModel
      .findOneAndUpdate(
        { _id: new Types.ObjectId(id), workspace_id: new Types.ObjectId(workspaceId) },
        { $set: set },
        { returnDocument: 'after' },
      )
      .exec();
    return updated ? toCustomerEntity(updated) : null;
  }

  async deleteCustomersByBatch(workspaceId: string, batchId: string): Promise<number> {
    if (!Types.ObjectId.isValid(batchId)) return 0;
    const wsOid = new Types.ObjectId(workspaceId);
    const batchOid = new Types.ObjectId(batchId);
    const docs = await this.customerModel
      .find({ workspace_id: wsOid, source_batch_id: batchOid })
      .select({ _id: 1 })
      .exec();
    const ids = docs.map((d) => d._id);
    if (ids.length > 0) {
      await this.identityModel
        .deleteMany({ workspace_id: wsOid, customer_id: trusted({ $in: ids }) })
        .exec();
      await this.consentModel
        .deleteMany({ workspace_id: wsOid, customer_id: trusted({ $in: ids }) })
        .exec();
      await this.customerModel
        .deleteMany({ workspace_id: wsOid, _id: trusted({ $in: ids }) })
        .exec();
    }
    return ids.length;
  }

  async upsertIdentity(input: {
    workspaceId: string;
    customerId: string;
    type: CdpIdentityType;
    valueNormalized: string;
  }): Promise<CdpCustomerIdentityEntity> {
    const doc = await this.identityModel
      .findOneAndUpdate(
        {
          workspace_id: new Types.ObjectId(input.workspaceId),
          type: input.type,
          value_normalized: input.valueNormalized,
        },
        { $set: { customer_id: new Types.ObjectId(input.customerId) } },
        { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true },
      )
      .exec();
    return toIdentityEntity(doc);
  }

  async findIdentity(
    workspaceId: string,
    type: CdpIdentityType,
    valueNormalized: string,
  ): Promise<CdpCustomerIdentityEntity | null> {
    const doc = await this.identityModel
      .findOne({
        workspace_id: new Types.ObjectId(workspaceId),
        type,
        value_normalized: valueNormalized,
      })
      .exec();
    return doc ? toIdentityEntity(doc) : null;
  }

  async listIdentitiesByCustomer(
    workspaceId: string,
    customerId: string,
  ): Promise<CdpCustomerIdentityEntity[]> {
    if (!Types.ObjectId.isValid(customerId)) return [];
    const docs = await this.identityModel
      .find({
        workspace_id: new Types.ObjectId(workspaceId),
        customer_id: new Types.ObjectId(customerId),
      })
      .exec();
    return docs.map(toIdentityEntity);
  }

  async reassignIdentities(
    workspaceId: string,
    fromCustomerId: string,
    toCustomerId: string,
  ): Promise<number> {
    const res = await this.identityModel
      .updateMany(
        {
          workspace_id: new Types.ObjectId(workspaceId),
          customer_id: new Types.ObjectId(fromCustomerId),
        },
        { $set: { customer_id: new Types.ObjectId(toCustomerId) } },
      )
      .exec();
    return res.modifiedCount;
  }

  async deleteIdentitiesByCustomer(workspaceId: string, customerId: string): Promise<number> {
    if (!Types.ObjectId.isValid(customerId)) return 0;
    const res = await this.identityModel
      .deleteMany({
        workspace_id: new Types.ObjectId(workspaceId),
        customer_id: new Types.ObjectId(customerId),
      })
      .exec();
    return res.deletedCount;
  }

  async upsertConsent(input: {
    workspaceId: string;
    customerId: string;
    channel: CdpConsentChannel;
    purpose: CdpConsentPurpose;
    status: CdpConsentStatus;
    source: string;
    evidence: string | null;
    recordedBy: string | null;
  }): Promise<CdpConsentEntity> {
    const doc = await this.consentModel
      .findOneAndUpdate(
        {
          workspace_id: new Types.ObjectId(input.workspaceId),
          customer_id: new Types.ObjectId(input.customerId),
          channel: input.channel,
          purpose: input.purpose,
        },
        {
          $set: {
            status: input.status,
            source: input.source,
            evidence: input.evidence,
            recorded_by: input.recordedBy ? new Types.ObjectId(input.recordedBy) : null,
            recorded_at: new Date(),
          },
        },
        { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true },
      )
      .exec();
    return toConsentEntity(doc);
  }

  async listConsentsByCustomer(
    workspaceId: string,
    customerId: string,
  ): Promise<CdpConsentEntity[]> {
    if (!Types.ObjectId.isValid(customerId)) return [];
    const docs = await this.consentModel
      .find({
        workspace_id: new Types.ObjectId(workspaceId),
        customer_id: new Types.ObjectId(customerId),
      })
      .exec();
    return docs.map(toConsentEntity);
  }

  async listConsentsByWorkspace(workspaceId: string): Promise<CdpConsentEntity[]> {
    const docs = await this.consentModel
      .find({ workspace_id: new Types.ObjectId(workspaceId) })
      .exec();
    return docs.map(toConsentEntity);
  }

  async deleteConsentsByCustomer(workspaceId: string, customerId: string): Promise<number> {
    if (!Types.ObjectId.isValid(customerId)) return 0;
    const res = await this.consentModel
      .deleteMany({
        workspace_id: new Types.ObjectId(workspaceId),
        customer_id: new Types.ObjectId(customerId),
      })
      .exec();
    return res.deletedCount;
  }

  async purgeCustomerBronzeAndSilver(
    workspaceId: string,
    customerId: string,
  ): Promise<{ rawDeleted: number; cleanDeleted: number }> {
    const wsOid = new Types.ObjectId(workspaceId);
    const cleanDocs = await this.cleanModel
      .find({ workspace_id: wsOid, promoted_customer_id: new Types.ObjectId(customerId) })
      .select({ _id: 1, raw_record_id: 1 })
      .exec();
    const rawIds = cleanDocs.map((d) => d.raw_record_id);
    const cleanRes = await this.cleanModel
      .deleteMany({ workspace_id: wsOid, promoted_customer_id: new Types.ObjectId(customerId) })
      .exec();
    const rawRes =
      rawIds.length > 0
        ? await this.rawModel
            .deleteMany({ workspace_id: wsOid, _id: trusted({ $in: rawIds }) })
            .exec()
        : { deletedCount: 0 };
    return { rawDeleted: rawRes.deletedCount, cleanDeleted: cleanRes.deletedCount };
  }

  async createSegment(input: {
    workspaceId: string;
    name: string;
    description: string | null;
    mode: 'dynamic' | 'static';
    match: 'all' | 'any';
    conditions: SegmentCondition[];
    staticCustomerIds: string[];
    lastCount: number;
    createdBy: string | null;
  }): Promise<CdpSegmentEntity> {
    const created = await this.segmentModel.create({
      workspace_id: new Types.ObjectId(input.workspaceId),
      name: input.name,
      description: input.description,
      mode: input.mode,
      match: input.match,
      conditions: input.conditions,
      static_customer_ids: input.staticCustomerIds.map((id) => new Types.ObjectId(id)),
      last_count: input.lastCount,
      created_by: input.createdBy ? new Types.ObjectId(input.createdBy) : null,
    });
    return toSegmentEntity(created);
  }

  async listSegments(workspaceId: string): Promise<CdpSegmentEntity[]> {
    const docs = await this.segmentModel
      .find({ workspace_id: new Types.ObjectId(workspaceId) })
      .sort({ created_at: -1 })
      .exec();
    return docs.map(toSegmentEntity);
  }

  async findSegmentById(workspaceId: string, id: string): Promise<CdpSegmentEntity | null> {
    if (!Types.ObjectId.isValid(id)) return null;
    const doc = await this.segmentModel
      .findOne({ _id: new Types.ObjectId(id), workspace_id: new Types.ObjectId(workspaceId) })
      .exec();
    return doc ? toSegmentEntity(doc) : null;
  }

  async updateSegmentCount(workspaceId: string, id: string, lastCount: number): Promise<void> {
    if (!Types.ObjectId.isValid(id)) return;
    await this.segmentModel
      .updateOne(
        { _id: new Types.ObjectId(id), workspace_id: new Types.ObjectId(workspaceId) },
        { $set: { last_count: lastCount } },
      )
      .exec();
  }
}
