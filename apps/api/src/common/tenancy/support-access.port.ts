import { SetMetadata } from '@nestjs/common';
import type { WorkspaceStatus } from '@kconnect/shared';
import type { AuthenticatedUser } from '../auth/auth-user.types';

export const SUPPORT_ACCESS = Symbol('SUPPORT_ACCESS');
export const ALLOW_SUPPORT = Symbol('ALLOW_SUPPORT');
export const AllowSupport = () => SetMetadata(ALLOW_SUPPORT, true);

export interface SupportAccessPort {
  validate(
    user: AuthenticatedUser,
    address?: string,
  ): Promise<{ status: WorkspaceStatus; slug: string }>;
}
