import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import type { SocialChannelKind } from '@kconnect/shared';
import type { ChannelIdentityEntity } from '../../domain/social-channel.entity';
import type {
  ChannelIdentityRepository,
  UpsertChannelIdentityInput,
} from '../../domain/social-channel.repository';
import {
  ChannelIdentitySchemaModel,
  type ChannelIdentityDocument,
} from '../schemas/channel-identity.schema';

function toEntity(doc: ChannelIdentityDocument): ChannelIdentityEntity {
  return {
    id: doc._id.toString(),
    workspaceId: doc.workspace_id.toString(),
    channelAccountId: doc.channel_account_id.toString(),
    kind: doc.kind,
    externalUserId: doc.external_user_id,
    contactId: doc.contact_id ? doc.contact_id.toString() : null,
    displayName: doc.display_name,
    avatarUrl: doc.avatar_url,
    phone: doc.phone,
    profileSnapshot: doc.profile_snapshot ?? {},
    lastInteractionAt: doc.last_interaction_at,
    createdAt: doc.created_at,
    updatedAt: doc.updated_at,
    version: doc.version,
  };
}

@Injectable()
export class ChannelIdentityMongoRepository implements ChannelIdentityRepository {
  constructor(
    @InjectModel(ChannelIdentitySchemaModel.name)
    private readonly model: Model<ChannelIdentityDocument>,
  ) {}

  async upsert(input: UpsertChannelIdentityInput): Promise<ChannelIdentityEntity> {
    const set: Record<string, unknown> = {
      kind: input.kind,
    };
    if (input.contactId !== undefined) {
      set.contact_id = input.contactId ? new Types.ObjectId(input.contactId) : null;
    }
    if (input.displayName !== undefined) set.display_name = input.displayName;
    if (input.avatarUrl !== undefined) set.avatar_url = input.avatarUrl;
    if (input.phone !== undefined) set.phone = input.phone;
    if (input.profileSnapshot !== undefined) set.profile_snapshot = input.profileSnapshot;
    if (input.lastInteractionAt !== undefined) set.last_interaction_at = input.lastInteractionAt;

    const doc = await this.model
      .findOneAndUpdate(
        {
          workspace_id: new Types.ObjectId(input.workspaceId),
          channel_account_id: new Types.ObjectId(input.channelAccountId),
          external_user_id: input.externalUserId,
        },
        { $set: set },
        { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true },
      )
      .exec();
    return toEntity(doc);
  }

  async findByExternalUser(
    workspaceId: string,
    channelAccountId: string,
    externalUserId: string,
  ): Promise<ChannelIdentityEntity | null> {
    if (!Types.ObjectId.isValid(channelAccountId)) return null;
    const doc = await this.model
      .findOne({
        workspace_id: new Types.ObjectId(workspaceId),
        channel_account_id: new Types.ObjectId(channelAccountId),
        external_user_id: externalUserId,
      })
      .exec();
    return doc ? toEntity(doc) : null;
  }

  async listByAccount(
    workspaceId: string,
    channelAccountId: string,
  ): Promise<ChannelIdentityEntity[]> {
    if (!Types.ObjectId.isValid(channelAccountId)) return [];
    const docs = await this.model
      .find({
        workspace_id: new Types.ObjectId(workspaceId),
        channel_account_id: new Types.ObjectId(channelAccountId),
      })
      .sort({ updated_at: -1 })
      .limit(200)
      .exec();
    return docs.map(toEntity);
  }

  async deleteByExternalUser(
    workspaceId: string,
    kind: SocialChannelKind,
    externalUserId: string,
  ): Promise<number> {
    const res = await this.model
      .deleteMany({
        workspace_id: new Types.ObjectId(workspaceId),
        kind,
        external_user_id: externalUserId,
      })
      .exec();
    return res.deletedCount;
  }
}
