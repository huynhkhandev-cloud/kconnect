import { Module } from '@nestjs/common';
import { SettingsModule } from '../settings';
import { PrivacyRetentionJob } from './application/privacy-retention.job';
import { PrivacyService } from './application/privacy.service';
import { PRIVACY_REPOSITORY } from './domain/privacy.repository';
import { PrivacyMongoRepository } from './infrastructure/privacy.mongo-repository';
import { PrivacyController } from './presentation/privacy.controller';

@Module({
  imports: [SettingsModule],
  controllers: [PrivacyController],
  providers: [
    PrivacyService,
    PrivacyRetentionJob,
    {
      provide: PRIVACY_REPOSITORY,
      useClass: PrivacyMongoRepository,
    },
  ],
  exports: [PrivacyService, PrivacyRetentionJob],
})
export class PrivacyModule {}
