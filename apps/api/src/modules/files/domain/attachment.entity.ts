import type { AttachmentUploaderType } from '@kconnect/shared';

export interface AttachmentEntity {
  id: string;
  ticketId: string | null;
  messageId: string | null;
  originalName: string;
  storedName: string;
  mimeType: string;
  sizeBytes: number;
  storageDriver: 'local_disk' | 's3';
  storagePath: string;
  sha256: string;
  uploadedByType: AttachmentUploaderType;
  uploadedById: string;
  isScanned: boolean;
  deletedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}
