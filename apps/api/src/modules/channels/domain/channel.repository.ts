import type {
  ChannelEntity,
  CreateChannelRecordInput,
  ListChannelsFilter,
  UpdateChannelRecordInput,
} from './channel.entity';

export const CHANNEL_REPOSITORY = Symbol('CHANNEL_REPOSITORY');

export interface ChannelRepository {
  create(input: CreateChannelRecordInput): Promise<ChannelEntity>;
  findById(id: string): Promise<ChannelEntity | null>;
  findActiveByPublicToken(publicToken: string): Promise<ChannelEntity | null>;
  findAll(filter: ListChannelsFilter): Promise<ChannelEntity[]>;
  update(id: string, patch: UpdateChannelRecordInput): Promise<ChannelEntity | null>;
  rotatePublicToken(id: string, nextPublicToken: string): Promise<ChannelEntity | null>;
  rotateIdentitySecret(
    id: string,
    nextIdentitySecretEncrypted: string,
  ): Promise<ChannelEntity | null>;
  softDelete(id: string, deletedAt: Date): Promise<boolean>;
}
