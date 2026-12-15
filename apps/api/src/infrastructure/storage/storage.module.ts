import { Global, Module } from '@nestjs/common';
import { STORAGE_PORT } from '../../common/storage/storage.port';
import { LocalDiskStorageAdapter } from './local-disk-storage.adapter';

@Global()
@Module({
  providers: [
    LocalDiskStorageAdapter,
    {
      provide: STORAGE_PORT,
      useExisting: LocalDiskStorageAdapter,
    },
  ],
  exports: [STORAGE_PORT, LocalDiskStorageAdapter],
})
export class StorageModule {}
