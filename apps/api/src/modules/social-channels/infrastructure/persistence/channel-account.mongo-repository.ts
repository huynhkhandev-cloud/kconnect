import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types, trusted } from 'mongoose';
import type { SocialAccountHealthStatus, SocialChannelKind } from '@kconnect/shared';
import type { ChannelAccountEntity } from '../../domain/social-channel.entity';
import type {
  ChannelAccountRepository,
  CreateChannelAccountInput,
  UpdateChannelAccountPatch,
} from '../../domain/social-channel.repository';
import {
  ChannelAccountSchemaModel,
  type ChannelAccountDocument,
} from '../schemas/channel-account.schema';

function toEntity(doc: ChannelAccountDocument): ChannelAccountEntity {
  return {
    id: doc._id.toString(),
    workspaceId: doc.workspace_id.toString(),
    kind: doc.kind,
    externalId: doc.external_id,
    displayName: doc.display_name,
    credentialsCiphertext: doc.credentials_ciphertext,
    webhookSecretCiphertext: doc.webhook_secret_ciphertext,
    status: doc.status,
    tokenExpiresAt: doc.token_expires_at,
    lastActivityAt: doc.last_activity_at,
    lastError: doc.last_error,
    riskConsentVersion: doc.risk_consent_version,
    riskConsentAcceptedBy: doc.risk_consent_accepted_by
      ? doc.risk_consent_accepted_by.toString()
      : null,
    riskConsentAcceptedAt: doc.risk_consent_accepted_at,
    dailyMessageCap: doc.daily_message_cap,
    minDelayMs: doc.min_delay_ms,
    dailySentCount: doc.daily_sent_count,
    dailySentDate: doc.daily_sent_date,
    createdAt: doc.created_at,
    updatedAt: doc.updated_at,
    version: doc.version,
  };
}

@Injectable()
export class ChannelAccountMongoRepository implements ChannelAccountRepository {
  constructor(
    @InjectModel(ChannelAccountSchemaModel.name)
    private readonly model: Model<ChannelAccountDocument>,
  ) {}

  async create(input: CreateChannelAccountInput): Promise<ChannelAccountEntity> {
    const created = await this.model.create({
      workspace_id: new Types.ObjectId(input.workspaceId),
      kind: input.kind,
      external_id: input.externalId,
      display_name: input.displayName,
      credentials_ciphertext: input.credentialsCiphertext,
      webhook_secret_ciphertext: input.webhookSecretCiphertext ?? null,
      status: input.status ?? 'ok',
      token_expires_at: input.tokenExpiresAt ?? null,
      risk_consent_version: input.riskConsentVersion ?? null,
      risk_consent_accepted_by: input.riskConsentAcceptedBy
        ? new Types.ObjectId(input.riskConsentAcceptedBy)
        : null,
      risk_consent_accepted_at: input.riskConsentAcceptedAt ?? null,
      daily_message_cap: input.dailyMessageCap ?? null,
      min_delay_ms: input.minDelayMs ?? null,
      daily_sent_count: 0,
      daily_sent_date: null,
    });
    return toEntity(created);
  }

  async findById(workspaceId: string, id: string): Promise<ChannelAccountEntity | null> {
    if (!Types.ObjectId.isValid(id)) return null;
    const doc = await this.model
      .findOne({ _id: new Types.ObjectId(id), workspace_id: new Types.ObjectId(workspaceId) })
      .exec();
    return doc ? toEntity(doc) : null;
  }

  async findByExternalId(
    workspaceId: string,
    kind: SocialChannelKind,
    externalId: string,
  ): Promise<ChannelAccountEntity | null> {
    const doc = await this.model
      .findOne({
        workspace_id: new Types.ObjectId(workspaceId),
        kind,
        external_id: externalId,
      })
      .exec();
    return doc ? toEntity(doc) : null;
  }

  async listByWorkspace(
    workspaceId: string,
    filter?: { kind?: SocialChannelKind; status?: SocialAccountHealthStatus },
  ): Promise<ChannelAccountEntity[]> {
    const query: Record<string, unknown> = { workspace_id: new Types.ObjectId(workspaceId) };
    if (filter?.kind) query.kind = filter.kind;
    if (filter?.status) query.status = filter.status;
    const docs = await this.model.find(query).sort({ created_at: -1 }).exec();
    return docs.map(toEntity);
  }

  async countByKinds(workspaceId: string, kinds: readonly SocialChannelKind[]): Promise<number> {
    return this.model
      .countDocuments({
        workspace_id: new Types.ObjectId(workspaceId),
        kind: trusted({ $in: [...kinds] }),
        status: trusted({ $ne: 'disconnected' }),
      })
      .exec();
  }

  async update(
    workspaceId: string,
    id: string,
    patch: UpdateChannelAccountPatch,
  ): Promise<ChannelAccountEntity | null> {
    if (!Types.ObjectId.isValid(id)) return null;
    const set: Record<string, unknown> = {};
    if (patch.displayName !== undefined) set.display_name = patch.displayName;
    if (patch.credentialsCiphertext !== undefined) {
      set.credentials_ciphertext = patch.credentialsCiphertext;
    }
    if (patch.webhookSecretCiphertext !== undefined) {
      set.webhook_secret_ciphertext = patch.webhookSecretCiphertext;
    }
    if (patch.status !== undefined) set.status = patch.status;
    if (patch.tokenExpiresAt !== undefined) set.token_expires_at = patch.tokenExpiresAt;
    if (patch.lastActivityAt !== undefined) set.last_activity_at = patch.lastActivityAt;
    if (patch.lastError !== undefined) set.last_error = patch.lastError;
    if (patch.dailySentCount !== undefined) set.daily_sent_count = patch.dailySentCount;
    if (patch.dailySentDate !== undefined) set.daily_sent_date = patch.dailySentDate;

    const updated = await this.model
      .findOneAndUpdate(
        { _id: new Types.ObjectId(id), workspace_id: new Types.ObjectId(workspaceId) },
        { $set: set },
        { returnDocument: 'after' },
      )
      .exec();
    return updated ? toEntity(updated) : null;
  }

  async delete(workspaceId: string, id: string): Promise<boolean> {
    if (!Types.ObjectId.isValid(id)) return false;
    const res = await this.model
      .deleteOne({ _id: new Types.ObjectId(id), workspace_id: new Types.ObjectId(workspaceId) })
      .exec();
    return res.deletedCount > 0;
  }

  async listExpiringBefore(cutoff: Date): Promise<ChannelAccountEntity[]> {
    const docs = await this.model
      .find({
        token_expires_at: trusted({ $ne: null, $lte: cutoff }),
        status: trusted({ $ne: 'disconnected' }),
      })
      .exec();
    return docs.map(toEntity);
  }
}
