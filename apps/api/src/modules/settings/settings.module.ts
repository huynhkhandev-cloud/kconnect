import { Global, Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { CUSTOM_FIELD_VALIDATOR } from '../../common/classification/custom-field-validator.port';
import { TeamsModule } from '../teams';
import { UsersModule } from '../users';
import { AppSettingsService } from './application/app-settings.service';
import { BusinessHoursService } from './application/business-hours.service';
import { CannedResponsesService } from './application/canned-responses.service';
import { CategoriesService } from './application/categories.service';
import { ChannelAvailabilityService } from './application/channel-availability.service';
import { CustomFieldsService } from './application/custom-fields.service';
import { TagsService } from './application/tags.service';
import { APP_SETTINGS_REPOSITORY } from './domain/app-setting.repository';
import { BUSINESS_HOURS_REPOSITORY } from './domain/business-hours.repository';
import { CANNED_RESPONSE_REPOSITORY } from './domain/canned-response.repository';
import { CATEGORY_REPOSITORY } from './domain/category.repository';
import { CUSTOM_FIELD_REPOSITORY } from './domain/custom-field.repository';
import { TAG_REPOSITORY } from './domain/tag.repository';
import { AppSettingsMongoRepository } from './infrastructure/app-setting.mongo-repository';
import { AppSetting, AppSettingSchema } from './infrastructure/app-setting.schema';
import { BusinessHoursMongoRepository } from './infrastructure/business-hours.mongo-repository';
import { BusinessHours, BusinessHoursSchema } from './infrastructure/business-hours.schema';
import { CannedResponseMongoRepository } from './infrastructure/canned-response.mongo-repository';
import { CannedResponse, CannedResponseSchema } from './infrastructure/canned-response.schema';
import { CategoryMongoRepository } from './infrastructure/category.mongo-repository';
import { Category, CategorySchema } from './infrastructure/category.schema';
import { CustomFieldMongoRepository } from './infrastructure/custom-field.mongo-repository';
import {
  CustomFieldDefinition,
  CustomFieldDefinitionSchema,
} from './infrastructure/custom-field.schema';
import { TagMongoRepository } from './infrastructure/tag.mongo-repository';
import { Tag, TagSchema } from './infrastructure/tag.schema';
import { AppSettingsController } from './presentation/app-settings.controller';
import { BusinessHoursController } from './presentation/business-hours.controller';
import { CannedResponsesController } from './presentation/canned-responses.controller';
import { CategoriesController } from './presentation/categories.controller';
import { CustomFieldsController } from './presentation/custom-fields.controller';
import { TagsController } from './presentation/tags.controller';

@Global()
@Module({
  imports: [
    TeamsModule,
    UsersModule,
    MongooseModule.forFeature([
      { name: CannedResponse.name, schema: CannedResponseSchema },
      { name: BusinessHours.name, schema: BusinessHoursSchema },
      { name: Category.name, schema: CategorySchema },
      { name: Tag.name, schema: TagSchema },
      { name: CustomFieldDefinition.name, schema: CustomFieldDefinitionSchema },
      { name: AppSetting.name, schema: AppSettingSchema },
    ]),
  ],
  controllers: [
    CannedResponsesController,
    BusinessHoursController,
    CategoriesController,
    TagsController,
    CustomFieldsController,
    AppSettingsController,
  ],
  providers: [
    CannedResponseMongoRepository,
    {
      provide: CANNED_RESPONSE_REPOSITORY,
      useExisting: CannedResponseMongoRepository,
    },
    BusinessHoursMongoRepository,
    {
      provide: BUSINESS_HOURS_REPOSITORY,
      useExisting: BusinessHoursMongoRepository,
    },
    CategoryMongoRepository,
    {
      provide: CATEGORY_REPOSITORY,
      useExisting: CategoryMongoRepository,
    },
    TagMongoRepository,
    {
      provide: TAG_REPOSITORY,
      useExisting: TagMongoRepository,
    },
    CustomFieldMongoRepository,
    {
      provide: CUSTOM_FIELD_REPOSITORY,
      useExisting: CustomFieldMongoRepository,
    },
    AppSettingsMongoRepository,
    {
      provide: APP_SETTINGS_REPOSITORY,
      useExisting: AppSettingsMongoRepository,
    },
    CannedResponsesService,
    BusinessHoursService,
    ChannelAvailabilityService,
    CategoriesService,
    TagsService,
    CustomFieldsService,
    {
      provide: CUSTOM_FIELD_VALIDATOR,
      useExisting: CustomFieldsService,
    },
    AppSettingsService,
  ],
  exports: [
    CANNED_RESPONSE_REPOSITORY,
    BUSINESS_HOURS_REPOSITORY,
    CATEGORY_REPOSITORY,
    TAG_REPOSITORY,
    CUSTOM_FIELD_REPOSITORY,
    APP_SETTINGS_REPOSITORY,
    CUSTOM_FIELD_VALIDATOR,
    CannedResponsesService,
    BusinessHoursService,
    ChannelAvailabilityService,
    CategoriesService,
    TagsService,
    CustomFieldsService,
    AppSettingsService,
  ],
})
export class SettingsModule {}
