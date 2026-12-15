import { Global, Module } from '@nestjs/common';
import { AppConfigService } from '../../common/config/app-config.service';
import { STORAGE_PORT } from '../../common/storage/storage.port';
import { LocalDiskStorageAdapter } from './local-disk-storage.adapter';
import { S3StorageAdapter } from './s3-storage.adapter';

@Global()
@Module({
  providers: [
    LocalDiskStorageAdapter,
    S3StorageAdapter,
    {
      provide: STORAGE_PORT,
      inject: [AppConfigService, LocalDiskStorageAdapter, S3StorageAdapter],
      useFactory: (
        config: AppConfigService,
        localAdapter: LocalDiskStorageAdapter,
        s3Adapter: S3StorageAdapter,
      ) => (config.get('STORAGE_DRIVER') === 's3' ? s3Adapter : localAdapter),
    },
  ],
  exports: [STORAGE_PORT, LocalDiskStorageAdapter, S3StorageAdapter],
})
export class StorageModule {}
