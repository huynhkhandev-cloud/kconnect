import { Inject, Module, OnModuleInit, Optional } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import {
  ATTACHMENT_LINKER,
  type AttachmentLinkerPort,
} from '../../common/storage/attachment-linker.port';
import { TicketsModule } from '../tickets';
import { AttachmentHousekeepingJob } from './application/attachment-housekeeping.job';
import { FilesService } from './application/files.service';
import { ATTACHMENT_REPOSITORY } from './domain/attachment.repository';
import { JOB_LOCK_REPOSITORY } from './domain/job-lock.repository';
import { AttachmentMongoRepository } from './infrastructure/attachment.mongo-repository';
import { Attachment, AttachmentSchema } from './infrastructure/attachment.schema';
import { JobLockMongoRepository } from './infrastructure/job-lock.mongo-repository';
import { JobLock, JobLockSchema } from './infrastructure/job-lock.schema';
import { FilesController } from './presentation/files.controller';

interface BindablePort<T> {
  bindImplementation?: (impl: T) => void;
}

@Module({
  imports: [
    TicketsModule,
    MongooseModule.forFeature([
      { name: Attachment.name, schema: AttachmentSchema },
      { name: JobLock.name, schema: JobLockSchema },
    ]),
  ],
  controllers: [FilesController],
  providers: [
    AttachmentMongoRepository,
    {
      provide: ATTACHMENT_REPOSITORY,
      useExisting: AttachmentMongoRepository,
    },
    JobLockMongoRepository,
    {
      provide: JOB_LOCK_REPOSITORY,
      useExisting: JobLockMongoRepository,
    },
    FilesService,
    AttachmentHousekeepingJob,
  ],
  exports: [ATTACHMENT_REPOSITORY, JOB_LOCK_REPOSITORY, FilesService, AttachmentHousekeepingJob],
})
export class FilesModule implements OnModuleInit {
  constructor(
    private readonly filesService: FilesService,
    @Optional()
    @Inject(ATTACHMENT_LINKER)
    private readonly attachmentLinker?: AttachmentLinkerPort & BindablePort<AttachmentLinkerPort>,
  ) {}

  onModuleInit(): void {
    this.attachmentLinker?.bindImplementation?.(this.filesService);
  }
}
