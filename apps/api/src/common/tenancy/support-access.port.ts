import type { Request } from 'express';
import { SetMetadata } from '@nestjs/common';
import type { WorkspaceStatus } from '@kconnect/shared';
import type { AuthenticatedUser } from '../auth/auth-user.types';

export const SUPPORT_ACCESS = Symbol('SUPPORT_ACCESS');
export const ALLOW_SUPPORT = Symbol('ALLOW_SUPPORT');
export const AllowSupport = () => SetMetadata(ALLOW_SUPPORT, true);

export type SupportAudit = (
  outcome: 'success' | 'denied' | 'failed',
  count: number,
) => Promise<void>;
export interface SupportRequest extends Request {
  supportAudit?: SupportAudit;
}

export interface SupportAccessPort {
  validateSocket(user: AuthenticatedUser, ip: string, userAgent: string | null): Promise<void>;
  validate(
    user: AuthenticatedUser,
    request: SupportRequest,
  ): Promise<{
    status: WorkspaceStatus;
    slug: string;
    allowReplyAsSelf: boolean;
    approved: boolean;
  }>;
}
