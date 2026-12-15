export { ChannelsModule } from './channels.module';
export { ChannelsService } from './application/channels.service';
export { CHANNEL_REPOSITORY, type ChannelRepository } from './domain/channel.repository';
export {
  DEFAULT_WIDGET_SETTINGS,
  isOriginAllowedForChannel,
  mergeWidgetSettings,
  normalizeAllowedOrigins,
  resolvePreChatTopicCategoryId,
  type ChannelEntity,
  type CreateChannelRecordInput,
  type ListChannelsFilter,
  type UpdateChannelRecordInput,
} from './domain/channel.entity';
export { presentChannel } from './presentation/channels.presenter';
