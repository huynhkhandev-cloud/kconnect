import type { AttachmentResponse } from '@kconnect/shared';
import type { AttachmentEntity } from '../domain/attachment.entity';

export function presentAttachment(entity: AttachmentEntity): AttachmentResponse {
  return {
    id: entity.id,
    ticket_id: entity.ticketId,
    message_id: entity.messageId,
    original_name: entity.originalName,
    mime_type: entity.mimeType,
    size_bytes: entity.sizeBytes,
    is_scanned: entity.isScanned,
    uploaded_by_type: entity.uploadedByType,
    uploaded_by_id: entity.uploadedById,
    created_at: entity.createdAt.toISOString(),
  };
}
