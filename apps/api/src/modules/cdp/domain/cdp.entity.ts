import type {
  CdpCellQuality,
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

export interface CdpFieldDefinitionEntity {
  id: string;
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
  deletedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
  version: number;
}

export interface CdpImportBatchEntity {
  id: string;
  workspaceId: string;
  filename: string;
  fileHash: string;
  sheetName: string;
  headerRowIndex: number;
  headers: string[];
  mapping: Record<string, string | null>;
  duplicatePolicy: CdpDuplicatePolicy;
  defaultConsentStatus: CdpConsentStatus;
  defaultConsentEvidence: string | null;
  tags: string[];
  enableAiRepair: boolean;
  status: CdpImportStatus;
  counters: {
    total_rows: number;
    valid: number;
    fixed_rule: number;
    fixed_ai: number;
    needs_review: number;
    invalid: number;
    gold_created: number;
    gold_updated: number;
    duplicates_skipped: number;
  };
  uploaderId: string | null;
  startedAt: Date | null;
  finishedAt: Date | null;
  rolledBackAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
  version: number;
}

export interface CdpRawRecordEntity {
  id: string;
  workspaceId: string;
  batchId: string;
  sheet: string;
  rowNo: number;
  cells: Record<string, unknown>;
  createdAt: Date;
}

export interface SilverCellValue {
  value: string | number | boolean | null;
  original: unknown;
  quality: CdpCellQuality;
  reason: string | null;
  confidence: number;
  fixer: 'none' | 'rule' | 'ai' | 'human';
}

export interface CdpCleanRecordEntity {
  id: string;
  workspaceId: string;
  batchId: string;
  rawRecordId: string;
  rowNo: number;
  fields: Record<string, SilverCellValue>;
  hasNeedsReview: boolean;
  promotedCustomerId: string | null;
  createdAt: Date;
  updatedAt: Date;
  version: number;
}

export interface CustomerAttributeLineage {
  source: string;
  batchId: string | null;
  silverRecordId: string | null;
  updatedAt: string;
}

export interface CdpCustomerEntity {
  id: string;
  workspaceId: string;
  status: 'active' | 'merged' | 'deleted';
  mergedIntoId: string | null;
  attributes: Record<string, unknown>;
  attributeLineage: Record<string, CustomerAttributeLineage>;
  tags: string[];
  sourceBatchId: string | null;
  mergeSnapshot: Record<string, unknown> | null;
  mergedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
  version: number;
}

export interface CdpCustomerIdentityEntity {
  id: string;
  workspaceId: string;
  customerId: string;
  type: CdpIdentityType;
  valueNormalized: string;
  createdAt: Date;
}

export interface CdpConsentEntity {
  id: string;
  workspaceId: string;
  customerId: string;
  channel: CdpConsentChannel;
  purpose: CdpConsentPurpose;
  status: CdpConsentStatus;
  source: string;
  evidence: string | null;
  recordedBy: string | null;
  recordedAt: Date;
  createdAt: Date;
  updatedAt: Date;
  version: number;
}

export interface CdpSegmentEntity {
  id: string;
  workspaceId: string;
  name: string;
  description: string | null;
  mode: 'dynamic' | 'static';
  match: 'all' | 'any';
  conditions: SegmentCondition[];
  staticCustomerIds: string[];
  lastCount: number;
  createdBy: string | null;
  createdAt: Date;
  updatedAt: Date;
  version: number;
}
