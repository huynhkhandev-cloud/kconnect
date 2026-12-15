import type { CannedResponseScope } from '@kconnect/shared';

export interface CannedResponseEntity {
  id: string;
  shortcut: string;
  title: string;
  content: string;
  scope: CannedResponseScope;
  teamId: string | null;
  ownerId: string | null;
  ownerKey: string;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export function buildCannedOwnerKey(
  scope: CannedResponseScope,
  teamId: string | null,
  ownerId: string | null,
): string {
  if (scope === 'global') return 'global';
  if (scope === 'team') return `team:${teamId ?? ''}`;
  return `user:${ownerId ?? ''}`;
}
