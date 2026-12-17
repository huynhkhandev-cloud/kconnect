import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import type { CampaignChannel, CampaignRecipientStatus, EmailDesignBlock } from '@kconnect/shared';
import type {
  CampaignEntity,
  CampaignRecipientEntity,
  MessageTemplateEntity,
  SendingDomainEntity,
  SuppressionEntryEntity,
} from '../../domain/campaigns.entity';
import type { CampaignsRepository } from '../../domain/campaigns.repository';
import {
  CampaignRecipientSchemaModel,
  CampaignSchemaModel,
  MessageTemplateSchemaModel,
  SendingDomainSchemaModel,
  SuppressionEntrySchemaModel,
  type CampaignDocument,
  type CampaignRecipientDocument,
  type MessageTemplateDocument,
  type SendingDomainDocument,
  type SuppressionEntryDocument,
} from '../schemas/campaigns.schema';

const EMPTY_TOTALS: CampaignEntity['totals'] = {
  targeted: 0,
  eligible: 0,
  skipped: 0,
  sent: 0,
  delivered: 0,
  opened: 0,
  clicked: 0,
  bounced: 0,
  complained: 0,
  unsubscribed: 0,
  failed: 0,
  cost_vnd: 0,
};

function toTemplate(doc: MessageTemplateDocument): MessageTemplateEntity {
  return {
    id: doc._id.toString(),
    workspaceId: doc.workspace_id.toString(),
    channel: doc.channel,
    name: doc.name,
    subject: doc.subject,
    preheader: doc.preheader,
    blocks: doc.blocks ?? [],
    html: doc.html,
    text: doc.text,
    externalTemplateId: doc.external_template_id,
    variables: doc.variables ?? [],
    approvalStatus: doc.approval_status,
    warnings: doc.warnings ?? [],
    createdBy: doc.created_by ? doc.created_by.toString() : null,
    createdAt: doc.created_at,
    updatedAt: doc.updated_at,
    version: doc.version,
  };
}

function toDomain(doc: SendingDomainDocument): SendingDomainEntity {
  return {
    id: doc._id.toString(),
    workspaceId: doc.workspace_id.toString(),
    domain: doc.domain,
    verified: doc.verified,
    dnsRecords: doc.dns_records ?? [],
    verifiedAt: doc.verified_at,
    createdAt: doc.created_at,
    updatedAt: doc.updated_at,
    version: doc.version,
  };
}

function toSuppression(doc: SuppressionEntryDocument): SuppressionEntryEntity {
  return {
    id: doc._id.toString(),
    workspaceId: doc.workspace_id.toString(),
    channel: doc.channel,
    address: doc.address,
    reason: doc.reason,
    createdAt: doc.created_at,
  };
}

function toCampaign(doc: CampaignDocument): CampaignEntity {
  return {
    id: doc._id.toString(),
    workspaceId: doc.workspace_id.toString(),
    name: doc.name,
    objective: doc.objective,
    channel: doc.channel,
    templateId: doc.template_id.toString(),
    segmentId: doc.segment_id.toString(),
    sendingDomainId: doc.sending_domain_id ? doc.sending_domain_id.toString() : null,
    status: doc.status,
    scheduledAt: doc.scheduled_at,
    timezone: doc.timezone,
    isOtp: doc.is_otp,
    totals: { ...EMPTY_TOTALS, ...(doc.totals as Partial<CampaignEntity['totals']>) },
    createdBy: doc.created_by ? doc.created_by.toString() : null,
    startedAt: doc.started_at,
    finishedAt: doc.finished_at,
    createdAt: doc.created_at,
    updatedAt: doc.updated_at,
    version: doc.version,
  };
}

function toRecipient(doc: CampaignRecipientDocument): CampaignRecipientEntity {
  return {
    id: doc._id.toString(),
    workspaceId: doc.workspace_id.toString(),
    campaignId: doc.campaign_id.toString(),
    customerId: doc.customer_id.toString(),
    stepIndex: doc.step_index,
    channel: doc.channel,
    address: doc.address,
    status: doc.status,
    providerMessageId: doc.provider_message_id,
    costVnd: doc.cost_vnd,
    error: doc.error,
    createdAt: doc.created_at,
    updatedAt: doc.updated_at,
    version: doc.version,
  };
}

@Injectable()
export class CampaignsMongoRepository implements CampaignsRepository {
  constructor(
    @InjectModel(MessageTemplateSchemaModel.name)
    private readonly templateModel: Model<MessageTemplateDocument>,
    @InjectModel(SendingDomainSchemaModel.name)
    private readonly domainModel: Model<SendingDomainDocument>,
    @InjectModel(SuppressionEntrySchemaModel.name)
    private readonly suppressionModel: Model<SuppressionEntryDocument>,
    @InjectModel(CampaignSchemaModel.name)
    private readonly campaignModel: Model<CampaignDocument>,
    @InjectModel(CampaignRecipientSchemaModel.name)
    private readonly recipientModel: Model<CampaignRecipientDocument>,
  ) {}

  async createTemplate(input: {
    workspaceId: string;
    channel: CampaignChannel;
    name: string;
    subject: string | null;
    preheader: string | null;
    blocks: EmailDesignBlock[];
    html: string;
    text: string;
    externalTemplateId: string | null;
    variables: string[];
    warnings: string[];
    createdBy: string | null;
  }): Promise<MessageTemplateEntity> {
    const created = await this.templateModel.create({
      workspace_id: new Types.ObjectId(input.workspaceId),
      channel: input.channel,
      name: input.name,
      subject: input.subject,
      preheader: input.preheader,
      blocks: input.blocks,
      html: input.html,
      text: input.text,
      external_template_id: input.externalTemplateId,
      variables: input.variables,
      warnings: input.warnings,
      created_by: input.createdBy ? new Types.ObjectId(input.createdBy) : null,
    });
    return toTemplate(created);
  }

  async listTemplates(workspaceId: string): Promise<MessageTemplateEntity[]> {
    const docs = await this.templateModel
      .find({ workspace_id: new Types.ObjectId(workspaceId) })
      .sort({ created_at: -1 })
      .exec();
    return docs.map(toTemplate);
  }

  async findTemplateById(workspaceId: string, id: string): Promise<MessageTemplateEntity | null> {
    if (!Types.ObjectId.isValid(id)) return null;
    const doc = await this.templateModel
      .findOne({ _id: new Types.ObjectId(id), workspace_id: new Types.ObjectId(workspaceId) })
      .exec();
    return doc ? toTemplate(doc) : null;
  }

  async createSendingDomain(input: {
    workspaceId: string;
    domain: string;
    dnsRecords: SendingDomainEntity['dnsRecords'];
  }): Promise<SendingDomainEntity> {
    const created = await this.domainModel.create({
      workspace_id: new Types.ObjectId(input.workspaceId),
      domain: input.domain.toLowerCase(),
      verified: false,
      dns_records: input.dnsRecords,
    });
    return toDomain(created);
  }

  async listSendingDomains(workspaceId: string): Promise<SendingDomainEntity[]> {
    const docs = await this.domainModel
      .find({ workspace_id: new Types.ObjectId(workspaceId) })
      .sort({ created_at: -1 })
      .exec();
    return docs.map(toDomain);
  }

  async findSendingDomainById(
    workspaceId: string,
    id: string,
  ): Promise<SendingDomainEntity | null> {
    if (!Types.ObjectId.isValid(id)) return null;
    const doc = await this.domainModel
      .findOne({ _id: new Types.ObjectId(id), workspace_id: new Types.ObjectId(workspaceId) })
      .exec();
    return doc ? toDomain(doc) : null;
  }

  async verifySendingDomain(workspaceId: string, id: string): Promise<SendingDomainEntity | null> {
    if (!Types.ObjectId.isValid(id)) return null;
    const updated = await this.domainModel
      .findOneAndUpdate(
        { _id: new Types.ObjectId(id), workspace_id: new Types.ObjectId(workspaceId) },
        { $set: { verified: true, verified_at: new Date() } },
        { returnDocument: 'after' },
      )
      .exec();
    return updated ? toDomain(updated) : null;
  }

  async upsertSuppression(input: {
    workspaceId: string;
    channel: CampaignChannel;
    address: string;
    reason: SuppressionEntryEntity['reason'];
  }): Promise<SuppressionEntryEntity> {
    const doc = await this.suppressionModel
      .findOneAndUpdate(
        {
          workspace_id: new Types.ObjectId(input.workspaceId),
          channel: input.channel,
          address: input.address.toLowerCase().trim(),
        },
        { $set: { reason: input.reason } },
        { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true },
      )
      .exec();
    return toSuppression(doc);
  }

  async listSuppressions(
    workspaceId: string,
    channel?: CampaignChannel,
  ): Promise<SuppressionEntryEntity[]> {
    const query: Record<string, unknown> = { workspace_id: new Types.ObjectId(workspaceId) };
    if (channel) query.channel = channel;
    const docs = await this.suppressionModel.find(query).sort({ created_at: -1 }).limit(500).exec();
    return docs.map(toSuppression);
  }

  async isSuppressed(
    workspaceId: string,
    channel: CampaignChannel,
    address: string,
  ): Promise<boolean> {
    const found = await this.suppressionModel
      .exists({
        workspace_id: new Types.ObjectId(workspaceId),
        channel,
        address: address.toLowerCase().trim(),
      })
      .exec();
    return Boolean(found);
  }

  async createCampaign(input: {
    workspaceId: string;
    name: string;
    objective: string | null;
    channel: CampaignChannel;
    templateId: string;
    segmentId: string;
    sendingDomainId: string | null;
    scheduledAt: Date | null;
    timezone: string;
    isOtp: boolean;
    createdBy: string | null;
  }): Promise<CampaignEntity> {
    const created = await this.campaignModel.create({
      workspace_id: new Types.ObjectId(input.workspaceId),
      name: input.name,
      objective: input.objective,
      channel: input.channel,
      template_id: new Types.ObjectId(input.templateId),
      segment_id: new Types.ObjectId(input.segmentId),
      sending_domain_id: input.sendingDomainId ? new Types.ObjectId(input.sendingDomainId) : null,
      status: input.scheduledAt ? 'scheduled' : 'draft',
      scheduled_at: input.scheduledAt,
      timezone: input.timezone,
      is_otp: input.isOtp,
      totals: { ...EMPTY_TOTALS },
      created_by: input.createdBy ? new Types.ObjectId(input.createdBy) : null,
    });
    return toCampaign(created);
  }

  async listCampaigns(workspaceId: string): Promise<CampaignEntity[]> {
    const docs = await this.campaignModel
      .find({ workspace_id: new Types.ObjectId(workspaceId) })
      .sort({ created_at: -1 })
      .exec();
    return docs.map(toCampaign);
  }

  async findCampaignById(workspaceId: string, id: string): Promise<CampaignEntity | null> {
    if (!Types.ObjectId.isValid(id)) return null;
    const doc = await this.campaignModel
      .findOne({ _id: new Types.ObjectId(id), workspace_id: new Types.ObjectId(workspaceId) })
      .exec();
    return doc ? toCampaign(doc) : null;
  }

  async updateCampaign(
    workspaceId: string,
    id: string,
    patch: Parameters<CampaignsRepository['updateCampaign']>[2],
  ): Promise<CampaignEntity | null> {
    if (!Types.ObjectId.isValid(id)) return null;
    const set: Record<string, unknown> = {};
    if (patch.status !== undefined) set.status = patch.status;
    if (patch.totals !== undefined) set.totals = patch.totals;
    if (patch.startedAt !== undefined) set.started_at = patch.startedAt;
    if (patch.finishedAt !== undefined) set.finished_at = patch.finishedAt;

    const updated = await this.campaignModel
      .findOneAndUpdate(
        { _id: new Types.ObjectId(id), workspace_id: new Types.ObjectId(workspaceId) },
        { $set: set },
        { returnDocument: 'after' },
      )
      .exec();
    return updated ? toCampaign(updated) : null;
  }

  async upsertRecipientIdempotent(input: {
    workspaceId: string;
    campaignId: string;
    customerId: string;
    stepIndex: number;
    channel: CampaignChannel;
    address: string;
    status: CampaignRecipientStatus;
    providerMessageId?: string | null;
    costVnd?: number;
    error?: string | null;
  }): Promise<{ recipient: CampaignRecipientEntity; isDuplicate: boolean }> {
    const filter = {
      workspace_id: new Types.ObjectId(input.workspaceId),
      campaign_id: new Types.ObjectId(input.campaignId),
      customer_id: new Types.ObjectId(input.customerId),
      step_index: input.stepIndex,
    };
    const existing = await this.recipientModel.findOne(filter).exec();
    if (existing) {
      return { recipient: toRecipient(existing), isDuplicate: true };
    }
    const created = await this.recipientModel.create({
      ...filter,
      channel: input.channel,
      address: input.address,
      status: input.status,
      provider_message_id: input.providerMessageId ?? null,
      cost_vnd: input.costVnd ?? 0,
      error: input.error ?? null,
    });
    return { recipient: toRecipient(created), isDuplicate: false };
  }

  async listRecipients(
    workspaceId: string,
    campaignId: string,
    limit = 200,
  ): Promise<CampaignRecipientEntity[]> {
    if (!Types.ObjectId.isValid(campaignId)) return [];
    const docs = await this.recipientModel
      .find({
        workspace_id: new Types.ObjectId(workspaceId),
        campaign_id: new Types.ObjectId(campaignId),
      })
      .sort({ created_at: -1 })
      .limit(limit)
      .exec();
    return docs.map(toRecipient);
  }

  async findRecipientByProviderMessageId(
    providerMessageId: string,
  ): Promise<CampaignRecipientEntity | null> {
    const doc = await this.recipientModel
      .findOne({ provider_message_id: providerMessageId })
      .exec();
    return doc ? toRecipient(doc) : null;
  }

  async updateRecipientStatus(
    workspaceId: string,
    id: string,
    status: CampaignRecipientStatus,
  ): Promise<CampaignRecipientEntity | null> {
    if (!Types.ObjectId.isValid(id)) return null;
    const updated = await this.recipientModel
      .findOneAndUpdate(
        { _id: new Types.ObjectId(id), workspace_id: new Types.ObjectId(workspaceId) },
        { $set: { status } },
        { returnDocument: 'after' },
      )
      .exec();
    return updated ? toRecipient(updated) : null;
  }
}
