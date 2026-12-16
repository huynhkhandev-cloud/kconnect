import { TenantContext } from '../../../common/tenancy/tenant-context.util';

/**
 * Centralized Socket.IO room naming helpers (docs/07-realtime-events.md §2 & §8).
 */
export const BOARD_ROOM = 'board';

export function entitlementRoom(workspaceId: string): string {
  return TenantContext.getNamespacedKey('entitlements', workspaceId);
}

export function billingRoom(workspaceId: string): string {
  return TenantContext.getNamespacedKey('billing', workspaceId);
}

export function userRoom(userId: string): string {
  return `user:${userId}`;
}

export function teamRoom(teamId: string): string {
  return `team:${teamId}`;
}

export function ticketRoom(ticketId: string): string {
  return `ticket:${ticketId}`;
}

export function contactRoom(contactId: string): string {
  return `contact:${contactId}`;
}
