import type { AttachmentUploaderType } from '@kconnect/shared';
import type { AttachmentEntity } from './attachment.entity';

export const ATTACHMENT_REPOSITORY = Symbol('ATTACHMENT_REPOSITORY');

export interface CreateAttachmentData {
  storageLimitMb?: number;
  ticketId?: string | null;
  messageId?: string | null;
  originalName: string;
  storedName: string;
  mimeType: string;
  sizeBytes: number;
  storageDriver: 'local_disk' | 's3';
  storagePath: string;
  sha256: string;
  uploadedByType: AttachmentUploaderType;
  uploadedById: string;
  isScanned?: boolean;
}

export interface AttachmentRepository {
  create(data: CreateAttachmentData): Promise<AttachmentEntity>;
  findById(id: string): Promise<AttachmentEntity | null>;
  findByIds(ids: string[]): Promise<AttachmentEntity[]>;
  existsByStoragePath(storagePath: string): Promise<boolean>;
  sumUploadedBytesSince(
    uploaderType: AttachmentUploaderType,
    uploaderId: string,
    since: Date,
  ): Promise<number>;
  attachToMessage(attachmentIds: string[], ticketId: string, messageId: string): Promise<number>;
  findUnattachedOlderThan(cutoff: Date, limit: number): Promise<AttachmentEntity[]>;
  softDelete(id: string, now: Date): Promise<boolean>;
}
