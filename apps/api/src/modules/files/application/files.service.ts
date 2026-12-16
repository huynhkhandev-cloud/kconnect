import { createHash } from 'node:crypto';
import type { Readable } from 'node:stream';
import { Inject, Injectable, Optional } from '@nestjs/common';
import {
  CONTACT_DAILY_UPLOAD_QUOTA_BYTES,
  MAX_ATTACHMENTS_PER_MESSAGE,
  type AttachmentUploaderType,
} from '@kconnect/shared';
import type { AuthenticatedUser } from '../../../common/auth/auth-user.types';
import {
  ENTITLEMENT_SERVICE,
  type EntitlementServicePort,
} from '../../../common/billing/entitlement.port';
import { AppConfigService } from '../../../common/config/app-config.service';
import { AppError } from '../../../common/errors/app-error.util';
import type {
  AttachmentLinkerPort,
  AttachmentOwnershipCheckInput,
} from '../../../common/storage/attachment-linker.port';
import { STORAGE_PORT, type StoragePort } from '../../../common/storage/storage.port';
import { TICKET_REPOSITORY, TicketsService, type TicketRepository } from '../../tickets';
import type { AttachmentEntity } from '../domain/attachment.entity';
import { ATTACHMENT_REPOSITORY, type AttachmentRepository } from '../domain/attachment.repository';
import { isInlineImageMime, validateUploadedFile } from '../domain/file-validation.util';

export interface UploadedFilePayload {
  originalname: string;
  size: number;
  buffer: Buffer;
}

export interface AttachmentDownloadResult {
  attachment: AttachmentEntity;
  stream: Readable;
  contentDisposition: string;
}

const DAY_MS = 24 * 60 * 60 * 1000;

@Injectable()
export class FilesService implements AttachmentLinkerPort {
  constructor(
    @Inject(ATTACHMENT_REPOSITORY)
    private readonly attachments: AttachmentRepository,
    @Inject(STORAGE_PORT)
    private readonly storage: StoragePort,
    private readonly config: AppConfigService,
    private readonly ticketsService: TicketsService,
    @Inject(TICKET_REPOSITORY)
    private readonly ticketRepo: TicketRepository,
    @Optional()
    @Inject(ENTITLEMENT_SERVICE)
    private readonly entitlements?: EntitlementServicePort,
  ) {}

  async uploadForUser(
    actor: AuthenticatedUser,
    file: UploadedFilePayload,
  ): Promise<AttachmentEntity> {
    return this.uploadInternal('user', actor.id, file);
  }

  async uploadForContact(contactId: string, file: UploadedFilePayload): Promise<AttachmentEntity> {
    return this.uploadInternal('contact', contactId, file);
  }

  async downloadForUser(
    actor: AuthenticatedUser,
    fileId: string,
  ): Promise<AttachmentDownloadResult> {
    const attachment = await this.attachments.findById(fileId);
    if (!attachment) {
      throw new AppError('not_found', 'Attachment not found');
    }

    if (attachment.ticketId) {
      // Enforces ticket visibility & IDOR 404
      await this.ticketsService.getVisibleTicketEntity(actor, attachment.ticketId);
    } else {
      const isOwner = attachment.uploadedByType === 'user' && attachment.uploadedById === actor.id;
      const isPrivileged = actor.role === 'admin' || actor.role === 'manager';
      if (!isOwner && !isPrivileged) {
        throw new AppError('not_found', 'Attachment not found');
      }
    }

    return this.openDownloadStream(attachment);
  }

  async downloadForContact(contactId: string, fileId: string): Promise<AttachmentDownloadResult> {
    const attachment = await this.attachments.findById(fileId);
    if (!attachment) {
      throw new AppError('not_found', 'Attachment not found');
    }

    if (attachment.ticketId) {
      const ticket = await this.ticketRepo.findById(attachment.ticketId);
      if (!ticket || ticket.contactId !== contactId) {
        throw new AppError('not_found', 'Attachment not found');
      }
    } else {
      if (attachment.uploadedByType !== 'contact' || attachment.uploadedById !== contactId) {
        throw new AppError('not_found', 'Attachment not found');
      }
    }

    return this.openDownloadStream(attachment);
  }

  async deleteForUser(actor: AuthenticatedUser, fileId: string): Promise<{ deleted: true }> {
    const attachment = await this.attachments.findById(fileId);
    if (!attachment) {
      throw new AppError('not_found', 'Attachment not found');
    }

    const isPrivileged = actor.role === 'admin' || actor.role === 'manager';
    const isUnattachedOwner =
      attachment.messageId === null &&
      attachment.uploadedByType === 'user' &&
      attachment.uploadedById === actor.id;

    if (!isPrivileged && !isUnattachedOwner) {
      if (attachment.messageId !== null) {
        throw new AppError('forbidden', 'Attached files can only be deleted by a manager or admin');
      }
      throw new AppError('not_found', 'Attachment not found');
    }

    await this.attachments.softDelete(attachment.id, new Date());
    await this.storage.delete(attachment.storagePath);
    return { deleted: true };
  }

  async assertOwnedAndAttachable(input: AttachmentOwnershipCheckInput): Promise<void> {
    if (input.attachmentIds.length === 0) {
      return;
    }

    const uniqueIds = Array.from(new Set(input.attachmentIds));
    if (uniqueIds.length > MAX_ATTACHMENTS_PER_MESSAGE) {
      throw new AppError(
        'too_many_files',
        `At most ${MAX_ATTACHMENTS_PER_MESSAGE} attachments are allowed per message`,
      );
    }

    const found = await this.attachments.findByIds(uniqueIds);
    if (found.length !== uniqueIds.length) {
      throw new AppError('not_found', 'One or more attachments were not found');
    }

    for (const item of found) {
      if (item.uploadedByType !== input.uploaderType || item.uploadedById !== input.uploaderId) {
        throw new AppError('not_found', 'One or more attachments were not found');
      }
      if (item.ticketId && input.ticketId && item.ticketId !== input.ticketId) {
        throw new AppError(
          'business_rule_violated',
          'Attachment already belongs to another ticket',
        );
      }
      if (item.ticketId && !input.ticketId) {
        throw new AppError(
          'business_rule_violated',
          'Attachment already belongs to another ticket',
        );
      }
    }
  }

  async linkToMessage(attachmentIds: string[], ticketId: string, messageId: string): Promise<void> {
    if (attachmentIds.length === 0) {
      return;
    }
    const uniqueIds = Array.from(new Set(attachmentIds));
    await this.attachments.attachToMessage(uniqueIds, ticketId, messageId);
  }

  private async uploadInternal(
    uploaderType: AttachmentUploaderType,
    uploaderId: string,
    file: UploadedFilePayload,
  ): Promise<AttachmentEntity> {
    const maxBytes = this.config.get('MAX_UPLOAD_BYTES');
    if (file.size > maxBytes || file.buffer.byteLength > maxBytes) {
      throw new AppError(
        'file_too_large',
        `File exceeds the maximum allowed size of ${maxBytes} bytes`,
      );
    }

    let storageLimitMb: number | undefined;
    if (this.entitlements) {
      const resolved = await this.entitlements.get();
      if (resolved.enforced) {
        const planMaxUploadMb = resolved.values.max_upload_mb;
        if (typeof planMaxUploadMb === 'number' && planMaxUploadMb > 0) {
          const planMaxBytes = planMaxUploadMb * 1024 * 1024;
          if (file.buffer.byteLength > planMaxBytes) {
            throw new AppError(
              'limit_reached',
              `File exceeds plan maximum upload size of ${planMaxUploadMb} MB`,
              {
                feature: 'max_upload_mb',
                limit: planMaxUploadMb,
                current: Number((file.buffer.byteLength / (1024 * 1024)).toFixed(2)),
                upgrade_url: '/settings/billing/plans',
              },
            );
          }
        }
        const limit = resolved.values.storage_mb;
        if (typeof limit === 'number' && limit >= 0) storageLimitMb = limit;
        const deltaMb = file.buffer.byteLength / (1024 * 1024);
        await this.entitlements.assertWithinLimit('storage_mb', { delta: deltaMb });
      }
    }

    const validated = validateUploadedFile(file.originalname, file.buffer);
    if (!validated) {
      throw new AppError(
        'invalid_file_type',
        'File type is not allowed or does not match its content signature',
      );
    }

    if (uploaderType === 'contact') {
      const since = new Date(Date.now() - DAY_MS);
      const usedToday = await this.attachments.sumUploadedBytesSince('contact', uploaderId, since);
      if (usedToday + file.buffer.byteLength > CONTACT_DAILY_UPLOAD_QUOTA_BYTES) {
        throw new AppError('file_too_large', 'Daily attachment upload quota exceeded');
      }
    }

    const sha256 = createHash('sha256').update(file.buffer).digest('hex');
    const stored = await this.storage.put({
      extension: validated.extension,
      data: file.buffer,
    });

    try {
      return await this.attachments.create({
        storageLimitMb,
        originalName: validated.sanitizedOriginalName,
        storedName: stored.storedName,
        mimeType: validated.detectedMime,
        sizeBytes: file.buffer.byteLength,
        storageDriver: stored.driver,
        storagePath: stored.relativePath,
        sha256,
        uploadedByType: uploaderType,
        uploadedById: uploaderId,
        isScanned: false,
      });
    } catch (err) {
      await this.storage.delete(stored.relativePath);
      throw err;
    }
  }

  private async openDownloadStream(
    attachment: AttachmentEntity,
  ): Promise<AttachmentDownloadResult> {
    const stream = await this.storage.get(attachment.storagePath);
    const dispositionType = isInlineImageMime(attachment.mimeType) ? 'inline' : 'attachment';
    const safeQuotedName = attachment.originalName.replace(/["\\\r\n]/g, '_');
    return {
      attachment,
      stream,
      contentDisposition: `${dispositionType}; filename="${safeQuotedName}"`,
    };
  }
}
