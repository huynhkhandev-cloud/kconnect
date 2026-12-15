import { z } from 'zod';
import { objectIdSchema } from './common.schema';

export const ALLOWED_FILE_EXTENSIONS = [
  'jpg',
  'jpeg',
  'png',
  'gif',
  'webp',
  'pdf',
  'txt',
  'csv',
  'doc',
  'docx',
  'xls',
  'xlsx',
  'ppt',
  'pptx',
  'zip',
] as const;

export type AllowedFileExtension = (typeof ALLOWED_FILE_EXTENSIONS)[number];

export const IMAGE_MIME_TYPES = ['image/jpeg', 'image/png', 'image/gif', 'image/webp'] as const;

export type ImageMimeType = (typeof IMAGE_MIME_TYPES)[number];

export const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024;
export const MAX_ATTACHMENTS_PER_MESSAGE = 5;
export const CONTACT_DAILY_UPLOAD_QUOTA_BYTES = 50 * 1024 * 1024;
export const ATTACHMENT_ORPHAN_TTL_MS = 24 * 60 * 60 * 1000;

export const ATTACHMENT_UPLOADER_TYPES = ['user', 'contact'] as const;
export type AttachmentUploaderType = (typeof ATTACHMENT_UPLOADER_TYPES)[number];

export const fileIdParamSchema = z
  .object({
    id: objectIdSchema,
  })
  .strict();

export type FileIdParam = z.infer<typeof fileIdParamSchema>;

export const attachmentResponseSchema = z
  .object({
    id: objectIdSchema,
    ticket_id: objectIdSchema.nullable(),
    message_id: objectIdSchema.nullable(),
    original_name: z.string(),
    mime_type: z.string(),
    size_bytes: z.number().int().nonnegative(),
    is_scanned: z.boolean(),
    uploaded_by_type: z.enum(ATTACHMENT_UPLOADER_TYPES),
    uploaded_by_id: objectIdSchema,
    created_at: z.string(),
  })
  .strict();

export type AttachmentResponse = z.infer<typeof attachmentResponseSchema>;
