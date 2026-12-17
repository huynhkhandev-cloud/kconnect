import type {
  CdpConsentChannel,
  CdpConsentPurpose,
  CdpConsentStatus,
  CdpDuplicatePolicy,
  CdpFieldType,
  CdpIdentityType,
  CdpImportStatus,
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
} from './cdp.entity';

export const CDP_REPOSITORY = Symbol('CDP_REPOSITORY');

export interface CdpRepository {
  // Dynamic field definitions
  createField(input: {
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
  }): Promise<CdpFieldDefinitionEntity>;
  listFields(workspaceId: string, includeDeleted?: boolean): Promise<CdpFieldDefinitionEntity[]>;
  findFieldById(workspaceId: string, id: string): Promise<CdpFieldDefinitionEntity | null>;
  findFieldByKey(workspaceId: string, key: string): Promise<CdpFieldDefinitionEntity | null>;
  updateField(
    workspaceId: string,
    id: string,
    patch: {
      label?: string;
      options?: string[];
      isFilterable?: boolean;
      required?: boolean;
      deletedAt?: Date | null;
    },
  ): Promise<CdpFieldDefinitionEntity | null>;

  // Import batches + Bronze + Silver
  createImportBatch(input: {
    workspaceId: string;
    filename: string;
    fileHash: string;
    sheetName: string;
    headerRowIndex: number;
    headers: string[];
    uploaderId: string | null;
    totalRows: number;
  }): Promise<CdpImportBatchEntity>;
  findImportBatchById(workspaceId: string, id: string): Promise<CdpImportBatchEntity | null>;
  listImportBatches(workspaceId: string): Promise<CdpImportBatchEntity[]>;
  updateImportBatch(
    workspaceId: string,
    id: string,
    patch: Partial<{
      mapping: Record<string, string | null>;
      duplicatePolicy: CdpDuplicatePolicy;
      defaultConsentStatus: CdpConsentStatus;
      defaultConsentEvidence: string | null;
      tags: string[];
      enableAiRepair: boolean;
      status: CdpImportStatus;
      counters: CdpImportBatchEntity['counters'];
      startedAt: Date | null;
      finishedAt: Date | null;
      rolledBackAt: Date | null;
    }>,
  ): Promise<CdpImportBatchEntity | null>;
  insertRawRecords(
    records: Array<{
      workspaceId: string;
      batchId: string;
      sheet: string;
      rowNo: number;
      cells: Record<string, unknown>;
    }>,
  ): Promise<CdpRawRecordEntity[]>;
  listRawRecords(
    workspaceId: string,
    batchId: string,
    limit?: number,
  ): Promise<CdpRawRecordEntity[]>;
  deleteRawRecordsByBatch(workspaceId: string, batchId: string): Promise<number>;
  replaceCleanRecords(
    workspaceId: string,
    batchId: string,
    records: Array<{
      rawRecordId: string;
      rowNo: number;
      fields: Record<string, SilverCellValue>;
      hasNeedsReview: boolean;
      promotedCustomerId?: string | null;
    }>,
  ): Promise<CdpCleanRecordEntity[]>;
  listCleanRecords(
    workspaceId: string,
    batchId: string,
    onlyNeedsReview?: boolean,
  ): Promise<CdpCleanRecordEntity[]>;
  findCleanRecordById(workspaceId: string, id: string): Promise<CdpCleanRecordEntity | null>;
  updateCleanRecord(
    workspaceId: string,
    id: string,
    patch: {
      fields?: Record<string, SilverCellValue>;
      hasNeedsReview?: boolean;
      promotedCustomerId?: string | null;
    },
  ): Promise<CdpCleanRecordEntity | null>;

  // Gold customers, identities, consents
  createCustomer(input: {
    workspaceId: string;
    attributes: Record<string, unknown>;
    attributeLineage: Record<string, CustomerAttributeLineage>;
    tags: string[];
    sourceBatchId: string | null;
  }): Promise<CdpCustomerEntity>;
  findCustomerById(workspaceId: string, id: string): Promise<CdpCustomerEntity | null>;
  listActiveCustomers(workspaceId: string, limit?: number): Promise<CdpCustomerEntity[]>;
  updateCustomer(
    workspaceId: string,
    id: string,
    patch: Partial<{
      status: 'active' | 'merged' | 'deleted';
      mergedIntoId: string | null;
      attributes: Record<string, unknown>;
      attributeLineage: Record<string, CustomerAttributeLineage>;
      tags: string[];
      mergeSnapshot: Record<string, unknown> | null;
      mergedAt: Date | null;
    }>,
  ): Promise<CdpCustomerEntity | null>;
  deleteCustomersByBatch(workspaceId: string, batchId: string): Promise<number>;
  upsertIdentity(input: {
    workspaceId: string;
    customerId: string;
    type: CdpIdentityType;
    valueNormalized: string;
  }): Promise<CdpCustomerIdentityEntity>;
  findIdentity(
    workspaceId: string,
    type: CdpIdentityType,
    valueNormalized: string,
  ): Promise<CdpCustomerIdentityEntity | null>;
  listIdentitiesByCustomer(
    workspaceId: string,
    customerId: string,
  ): Promise<CdpCustomerIdentityEntity[]>;
  reassignIdentities(
    workspaceId: string,
    fromCustomerId: string,
    toCustomerId: string,
  ): Promise<number>;
  deleteIdentitiesByCustomer(workspaceId: string, customerId: string): Promise<number>;

  upsertConsent(input: {
    workspaceId: string;
    customerId: string;
    channel: CdpConsentChannel;
    purpose: CdpConsentPurpose;
    status: CdpConsentStatus;
    source: string;
    evidence: string | null;
    recordedBy: string | null;
  }): Promise<CdpConsentEntity>;
  listConsentsByCustomer(workspaceId: string, customerId: string): Promise<CdpConsentEntity[]>;
  listConsentsByWorkspace(workspaceId: string): Promise<CdpConsentEntity[]>;
  deleteConsentsByCustomer(workspaceId: string, customerId: string): Promise<number>;

  // Data subject erasure across Bronze/Silver/Gold (Nghị định 13/2023)
  purgeCustomerBronzeAndSilver(
    workspaceId: string,
    customerId: string,
    identifierValues: string[],
  ): Promise<{ rawDeleted: number; cleanDeleted: number }>;

  // Segments
  createSegment(input: {
    workspaceId: string;
    name: string;
    description: string | null;
    mode: 'dynamic' | 'static';
    match: 'all' | 'any';
    conditions: SegmentCondition[];
    staticCustomerIds: string[];
    lastCount: number;
    createdBy: string | null;
  }): Promise<CdpSegmentEntity>;
  listSegments(workspaceId: string): Promise<CdpSegmentEntity[]>;
  findSegmentById(workspaceId: string, id: string): Promise<CdpSegmentEntity | null>;
  updateSegmentCount(workspaceId: string, id: string, lastCount: number): Promise<void>;
}
