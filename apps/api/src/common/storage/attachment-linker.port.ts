import type { AttachmentUploaderType } from '@kconnect/shared';

export const ATTACHMENT_LINKER = Symbol('ATTACHMENT_LINKER');

export interface AttachmentOwnershipCheckInput {
  attachmentIds: string[];
  ticketId: string | null;
  uploaderType: AttachmentUploaderType;
  uploaderId: string;
}

export interface AttachmentLinkerPort {
  assertOwnedAndAttachable(input: AttachmentOwnershipCheckInput): Promise<void>;
  linkToMessage(attachmentIds: string[], ticketId: string, messageId: string): Promise<void>;
}
