import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Schema as MongooseSchema, Types } from 'mongoose';
import {
  CDP_CONSENT_CHANNELS,
  CDP_CONSENT_PURPOSES,
  CDP_CONSENT_STATUSES,
  CDP_DUPLICATE_POLICIES,
  CDP_FIELD_TYPES,
  CDP_IDENTITY_TYPES,
  CDP_IMPORT_STATUSES,
  CDP_NORMALIZERS,
  type CdpConsentChannel,
  type CdpConsentPurpose,
  type CdpConsentStatus,
  type CdpDuplicatePolicy,
  type CdpFieldType,
  type CdpIdentityType,
  type CdpImportStatus,
  type CdpNormalizer,
  type SegmentCondition,
} from '@kconnect/shared';
import type { CustomerAttributeLineage, SilverCellValue } from '../../domain/cdp.entity';

// 1. Dynamic Field Definitions
export type CdpFieldDefDocument = HydratedDocument<CdpFieldDefSchemaModel>;

@Schema({
  collection: 'cdp_field_definitions',
  timestamps: { createdAt: 'created_at', updatedAt: 'updated_at' },
  versionKey: 'version',
})
export class CdpFieldDefSchemaModel {
  @Prop({ type: Types.ObjectId, required: true, index: true })
  workspace_id!: Types.ObjectId;

  @Prop({ type: String, required: true, trim: true })
  key!: string;

  @Prop({ type: String, required: true, trim: true })
  label!: string;

  @Prop({ type: String, required: true, enum: CDP_FIELD_TYPES })
  type!: CdpFieldType;

  @Prop({ type: [String], default: () => [] })
  options!: string[];

  @Prop({ type: Boolean, default: false })
  is_identifier!: boolean;

  @Prop({ type: Boolean, default: false })
  is_pii!: boolean;

  @Prop({ type: Boolean, default: false })
  is_filterable!: boolean;

  @Prop({ type: Boolean, default: false })
  required!: boolean;

  @Prop({ type: String, enum: CDP_NORMALIZERS, default: 'none' })
  normalizer!: CdpNormalizer;

  @Prop({ type: Types.ObjectId, default: null })
  created_by!: Types.ObjectId | null;

  @Prop({ type: Date, default: null })
  deleted_at!: Date | null;

  created_at!: Date;
  updated_at!: Date;
  version!: number;
}
export const CdpFieldDefSchema = SchemaFactory.createForClass(CdpFieldDefSchemaModel);
CdpFieldDefSchema.index({ workspace_id: 1, key: 1 }, { unique: true });

// 2. Import Batches
export type CdpImportBatchDocument = HydratedDocument<CdpImportBatchSchemaModel>;

@Schema({
  collection: 'import_batches',
  timestamps: { createdAt: 'created_at', updatedAt: 'updated_at' },
  versionKey: 'version',
})
export class CdpImportBatchSchemaModel {
  @Prop({ type: Types.ObjectId, required: true, index: true })
  workspace_id!: Types.ObjectId;

  @Prop({ type: String, required: true })
  filename!: string;

  @Prop({ type: String, required: true })
  file_hash!: string;

  @Prop({ type: String, default: 'Sheet1' })
  sheet_name!: string;

  @Prop({ type: Number, default: 0 })
  header_row_index!: number;

  @Prop({ type: [String], default: () => [] })
  headers!: string[];

  @Prop({ type: MongooseSchema.Types.Mixed, default: () => ({}) })
  mapping!: Record<string, string | null>;

  @Prop({ type: String, enum: CDP_DUPLICATE_POLICIES, default: 'merge' })
  duplicate_policy!: CdpDuplicatePolicy;

  @Prop({ type: String, enum: CDP_CONSENT_STATUSES, default: 'unknown' })
  default_consent_status!: CdpConsentStatus;

  @Prop({ type: String, default: null })
  default_consent_evidence!: string | null;

  @Prop({ type: [String], default: () => [] })
  tags!: string[];

  @Prop({ type: Boolean, default: false })
  enable_ai_repair!: boolean;

  @Prop({ type: String, enum: CDP_IMPORT_STATUSES, default: 'uploaded' })
  status!: CdpImportStatus;

  @Prop({ type: MongooseSchema.Types.Mixed, default: () => ({}) })
  counters!: Record<string, number>;

  @Prop({ type: Types.ObjectId, default: null })
  uploader_id!: Types.ObjectId | null;

  @Prop({ type: Date, default: null })
  started_at!: Date | null;

  @Prop({ type: Date, default: null })
  finished_at!: Date | null;

  @Prop({ type: Date, default: null })
  rolled_back_at!: Date | null;

  created_at!: Date;
  updated_at!: Date;
  version!: number;
}
export const CdpImportBatchSchema = SchemaFactory.createForClass(CdpImportBatchSchemaModel);
CdpImportBatchSchema.index({ workspace_id: 1, created_at: -1 });

// 3. Bronze: raw_records (append-only)
export type CdpRawRecordDocument = HydratedDocument<CdpRawRecordSchemaModel>;

@Schema({
  collection: 'raw_records',
  timestamps: { createdAt: 'created_at', updatedAt: 'updated_at' },
  versionKey: 'version',
})
export class CdpRawRecordSchemaModel {
  @Prop({ type: Types.ObjectId, required: true, index: true })
  workspace_id!: Types.ObjectId;

  @Prop({ type: Types.ObjectId, required: true, index: true })
  batch_id!: Types.ObjectId;

  @Prop({ type: String, default: 'Sheet1' })
  sheet!: string;

  @Prop({ type: Number, required: true })
  row_no!: number;

  @Prop({ type: MongooseSchema.Types.Mixed, default: () => ({}) })
  cells!: Record<string, unknown>;

  created_at!: Date;
  updated_at!: Date;
  version!: number;
}
export const CdpRawRecordSchema = SchemaFactory.createForClass(CdpRawRecordSchemaModel);
CdpRawRecordSchema.index({ workspace_id: 1, batch_id: 1, row_no: 1 });

// 4. Silver: clean_records
export type CdpCleanRecordDocument = HydratedDocument<CdpCleanRecordSchemaModel>;

@Schema({
  collection: 'clean_records',
  timestamps: { createdAt: 'created_at', updatedAt: 'updated_at' },
  versionKey: 'version',
})
export class CdpCleanRecordSchemaModel {
  @Prop({ type: Types.ObjectId, required: true, index: true })
  workspace_id!: Types.ObjectId;

  @Prop({ type: Types.ObjectId, required: true, index: true })
  batch_id!: Types.ObjectId;

  @Prop({ type: Types.ObjectId, required: true })
  raw_record_id!: Types.ObjectId;

  @Prop({ type: Number, required: true })
  row_no!: number;

  @Prop({ type: MongooseSchema.Types.Mixed, default: () => ({}) })
  fields!: Record<string, SilverCellValue>;

  @Prop({ type: Boolean, default: false, index: true })
  has_needs_review!: boolean;

  @Prop({ type: Types.ObjectId, default: null })
  promoted_customer_id!: Types.ObjectId | null;

  created_at!: Date;
  updated_at!: Date;
  version!: number;
}
export const CdpCleanRecordSchema = SchemaFactory.createForClass(CdpCleanRecordSchemaModel);
CdpCleanRecordSchema.index({ workspace_id: 1, batch_id: 1, has_needs_review: 1 });

// 5. Gold: customers
export type CdpCustomerDocument = HydratedDocument<CdpCustomerSchemaModel>;

@Schema({
  collection: 'customers',
  timestamps: { createdAt: 'created_at', updatedAt: 'updated_at' },
  versionKey: 'version',
})
export class CdpCustomerSchemaModel {
  @Prop({ type: Types.ObjectId, required: true, index: true })
  workspace_id!: Types.ObjectId;

  @Prop({ type: String, enum: ['active', 'merged', 'deleted'], default: 'active', index: true })
  status!: 'active' | 'merged' | 'deleted';

  @Prop({ type: Types.ObjectId, default: null })
  merged_into_id!: Types.ObjectId | null;

  @Prop({ type: MongooseSchema.Types.Mixed, default: () => ({}) })
  attributes!: Record<string, unknown>;

  @Prop({ type: MongooseSchema.Types.Mixed, default: () => ({}) })
  attribute_lineage!: Record<string, CustomerAttributeLineage>;

  @Prop({ type: [String], default: () => [] })
  tags!: string[];

  @Prop({ type: Types.ObjectId, default: null, index: true })
  source_batch_id!: Types.ObjectId | null;

  @Prop({ type: MongooseSchema.Types.Mixed, default: null })
  merge_snapshot!: Record<string, unknown> | null;

  @Prop({ type: Date, default: null })
  merged_at!: Date | null;

  created_at!: Date;
  updated_at!: Date;
  version!: number;
}
export const CdpCustomerSchema = SchemaFactory.createForClass(CdpCustomerSchemaModel);
CdpCustomerSchema.index({ workspace_id: 1, status: 1, created_at: -1 });

// 6. Gold: customer_identities
export type CdpCustomerIdentityDocument = HydratedDocument<CdpCustomerIdentitySchemaModel>;

@Schema({
  collection: 'customer_identities',
  timestamps: { createdAt: 'created_at', updatedAt: 'updated_at' },
  versionKey: 'version',
})
export class CdpCustomerIdentitySchemaModel {
  @Prop({ type: Types.ObjectId, required: true, index: true })
  workspace_id!: Types.ObjectId;

  @Prop({ type: Types.ObjectId, required: true, index: true })
  customer_id!: Types.ObjectId;

  @Prop({ type: String, required: true, enum: CDP_IDENTITY_TYPES })
  type!: CdpIdentityType;

  @Prop({ type: String, required: true })
  value_normalized!: string;

  created_at!: Date;
  updated_at!: Date;
  version!: number;
}
export const CdpCustomerIdentitySchema = SchemaFactory.createForClass(
  CdpCustomerIdentitySchemaModel,
);
CdpCustomerIdentitySchema.index(
  { workspace_id: 1, type: 1, value_normalized: 1 },
  { unique: true },
);

// 7. Gold: consents
export type CdpConsentDocument = HydratedDocument<CdpConsentSchemaModel>;

@Schema({
  collection: 'consents',
  timestamps: { createdAt: 'created_at', updatedAt: 'updated_at' },
  versionKey: 'version',
})
export class CdpConsentSchemaModel {
  @Prop({ type: Types.ObjectId, required: true, index: true })
  workspace_id!: Types.ObjectId;

  @Prop({ type: Types.ObjectId, required: true, index: true })
  customer_id!: Types.ObjectId;

  @Prop({ type: String, required: true, enum: CDP_CONSENT_CHANNELS })
  channel!: CdpConsentChannel;

  @Prop({ type: String, required: true, enum: CDP_CONSENT_PURPOSES })
  purpose!: CdpConsentPurpose;

  @Prop({ type: String, required: true, enum: CDP_CONSENT_STATUSES })
  status!: CdpConsentStatus;

  @Prop({ type: String, required: true, default: 'manual' })
  source!: string;

  @Prop({ type: String, default: null })
  evidence!: string | null;

  @Prop({ type: Types.ObjectId, default: null })
  recorded_by!: Types.ObjectId | null;

  @Prop({ type: Date, required: true, default: () => new Date() })
  recorded_at!: Date;

  created_at!: Date;
  updated_at!: Date;
  version!: number;
}
export const CdpConsentSchema = SchemaFactory.createForClass(CdpConsentSchemaModel);
CdpConsentSchema.index(
  { workspace_id: 1, customer_id: 1, channel: 1, purpose: 1 },
  { unique: true },
);

// 8. Segments
export type CdpSegmentDocument = HydratedDocument<CdpSegmentSchemaModel>;

@Schema({
  collection: 'segments',
  timestamps: { createdAt: 'created_at', updatedAt: 'updated_at' },
  versionKey: 'version',
})
export class CdpSegmentSchemaModel {
  @Prop({ type: Types.ObjectId, required: true, index: true })
  workspace_id!: Types.ObjectId;

  @Prop({ type: String, required: true, trim: true })
  name!: string;

  @Prop({ type: String, default: null })
  description!: string | null;

  @Prop({ type: String, enum: ['dynamic', 'static'], default: 'dynamic' })
  mode!: 'dynamic' | 'static';

  @Prop({ type: String, enum: ['all', 'any'], default: 'all' })
  match!: 'all' | 'any';

  @Prop({ type: MongooseSchema.Types.Mixed, default: () => [] })
  conditions!: SegmentCondition[];

  @Prop({ type: [Types.ObjectId], default: () => [] })
  static_customer_ids!: Types.ObjectId[];

  @Prop({ type: Number, default: 0 })
  last_count!: number;

  @Prop({ type: Types.ObjectId, default: null })
  created_by!: Types.ObjectId | null;

  created_at!: Date;
  updated_at!: Date;
  version!: number;
}
export const CdpSegmentSchema = SchemaFactory.createForClass(CdpSegmentSchemaModel);
CdpSegmentSchema.index({ workspace_id: 1, created_at: -1 });
