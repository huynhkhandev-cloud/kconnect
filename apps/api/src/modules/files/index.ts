export { FilesModule } from './files.module';
export {
  FilesService,
  type AttachmentDownloadResult,
  type UploadedFilePayload,
} from './application/files.service';
export {
  AttachmentHousekeepingJob,
  type AttachmentHousekeepingReport,
} from './application/attachment-housekeeping.job';
export { ATTACHMENT_REPOSITORY, type AttachmentRepository } from './domain/attachment.repository';
export { JOB_LOCK_REPOSITORY, type JobLockRepository } from './domain/job-lock.repository';
export type { AttachmentEntity } from './domain/attachment.entity';
export { presentAttachment } from './presentation/attachment.presenter';
