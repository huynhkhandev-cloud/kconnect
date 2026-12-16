import { TenantContext } from '../../../common/tenancy/tenant-context.util';
import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { AppError } from '../../../common/errors/app-error.util';
import { applySoftDeleteFilter } from '../../../infrastructure/database/base-repository.util';
import { isValidObjectId } from '../../../infrastructure/database/object-id.util';
import type {
  ChannelEntity,
  CreateChannelRecordInput,
  ListChannelsFilter,
  UpdateChannelRecordInput,
} from '../domain/channel.entity';
import type { ChannelRepository } from '../domain/channel.repository';
import { mapChannelDocToEntity } from './channel.mapper';
import { ChannelDocument, HydratedChannelDocument } from './schemas/channel.schema';

function channelScope() {
  const workspaceId = TenantContext.get()?.workspaceId;
  return workspaceId ? { workspace_id: new Types.ObjectId(workspaceId) } : {};
}

function isDuplicateKeyError(err: unknown): boolean {
  return (
    typeof err === 'object' &&
    err !== null &&
    'code' in err &&
    (err as { code?: unknown }).code === 11000
  );
}

@Injectable()
export class ChannelMongoRepository implements ChannelRepository {
  constructor(
    @InjectModel(ChannelDocument.name)
    private readonly channelModel: Model<HydratedChannelDocument>,
  ) {}

  async create(input: CreateChannelRecordInput): Promise<ChannelEntity> {
    try {
      const doc = await this.channelModel.create({
        ...channelScope(),
        name: input.name.trim(),
        type: input.type,
        public_token: input.publicToken,
        identity_secret_encrypted: input.identitySecretEncrypted,
        allowed_origins: input.allowedOrigins,
        is_identity_verification_required: input.isIdentityVerificationRequired,
        requires_consent: input.requiresConsent,
        default_team_id: input.defaultTeamId ? new Types.ObjectId(input.defaultTeamId) : null,
        business_hours_id: input.businessHoursId ? new Types.ObjectId(input.businessHoursId) : null,
        widget_settings: input.widgetSettings,
        config: input.config,
        is_active: input.isActive,
      });
      return mapChannelDocToEntity(doc);
    } catch (err) {
      if (isDuplicateKeyError(err)) {
        throw new AppError('duplicate_resource', 'Channel token collision; please retry');
      }
      throw err;
    }
  }

  async findById(id: string): Promise<ChannelEntity | null> {
    if (!isValidObjectId(id)) {
      return null;
    }
    const doc = await this.channelModel
      .findOne(applySoftDeleteFilter({ ...channelScope(), _id: new Types.ObjectId(id) }))
      .exec();
    return doc ? mapChannelDocToEntity(doc) : null;
  }

  async findActiveByPublicToken(publicToken: string): Promise<ChannelEntity | null> {
    if (!publicToken.trim()) {
      return null;
    }
    const doc = await this.channelModel
      .findOne(applySoftDeleteFilter({ public_token: publicToken, is_active: true }))
      .exec();
    return doc ? mapChannelDocToEntity(doc) : null;
  }

  async findAll(filter: ListChannelsFilter): Promise<ChannelEntity[]> {
    const query: Record<string, unknown> = applySoftDeleteFilter(channelScope());
    if (filter.type !== undefined) {
      query.type = filter.type;
    }
    if (filter.isActive !== undefined) {
      query.is_active = filter.isActive;
    }
    const docs = await this.channelModel.find(query).sort({ created_at: -1 }).exec();
    return docs.map(mapChannelDocToEntity);
  }

  async update(id: string, patch: UpdateChannelRecordInput): Promise<ChannelEntity | null> {
    if (!isValidObjectId(id)) {
      return null;
    }

    const $set: Record<string, unknown> = {};
    if (patch.name !== undefined) $set.name = patch.name.trim();
    if (patch.allowedOrigins !== undefined) $set.allowed_origins = patch.allowedOrigins;
    if (patch.isIdentityVerificationRequired !== undefined) {
      $set.is_identity_verification_required = patch.isIdentityVerificationRequired;
    }
    if (patch.requiresConsent !== undefined) $set.requires_consent = patch.requiresConsent;
    if (patch.defaultTeamId !== undefined) {
      $set.default_team_id = patch.defaultTeamId ? new Types.ObjectId(patch.defaultTeamId) : null;
    }
    if (patch.businessHoursId !== undefined) {
      $set.business_hours_id = patch.businessHoursId
        ? new Types.ObjectId(patch.businessHoursId)
        : null;
    }
    if (patch.widgetSettings !== undefined) $set.widget_settings = patch.widgetSettings;
    if (patch.config !== undefined) $set.config = patch.config;
    if (patch.isActive !== undefined) $set.is_active = patch.isActive;

    const doc = await this.channelModel
      .findOneAndUpdate(
        applySoftDeleteFilter({ ...channelScope(), _id: new Types.ObjectId(id) }),
        { $set },
        { returnDocument: 'after' },
      )
      .exec();
    return doc ? mapChannelDocToEntity(doc) : null;
  }

  async rotatePublicToken(id: string, nextPublicToken: string): Promise<ChannelEntity | null> {
    if (!isValidObjectId(id)) {
      return null;
    }
    const doc = await this.channelModel
      .findOneAndUpdate(
        applySoftDeleteFilter({ ...channelScope(), _id: new Types.ObjectId(id) }),
        { $set: { public_token: nextPublicToken } },
        { returnDocument: 'after' },
      )
      .exec();
    return doc ? mapChannelDocToEntity(doc) : null;
  }

  async rotateIdentitySecret(
    id: string,
    nextIdentitySecretEncrypted: string,
  ): Promise<ChannelEntity | null> {
    if (!isValidObjectId(id)) {
      return null;
    }
    const doc = await this.channelModel
      .findOneAndUpdate(
        applySoftDeleteFilter({ ...channelScope(), _id: new Types.ObjectId(id) }),
        { $set: { identity_secret_encrypted: nextIdentitySecretEncrypted } },
        { returnDocument: 'after' },
      )
      .exec();
    return doc ? mapChannelDocToEntity(doc) : null;
  }

  async softDelete(id: string, deletedAt: Date): Promise<boolean> {
    if (!isValidObjectId(id)) {
      return false;
    }
    const res = await this.channelModel
      .updateOne(applySoftDeleteFilter({ ...channelScope(), _id: new Types.ObjectId(id) }), {
        $set: { deleted_at: deletedAt, is_active: false },
      })
      .exec();
    return res.modifiedCount === 1;
  }
}
