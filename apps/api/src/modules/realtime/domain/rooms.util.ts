import { TenantContext } from '../../../common/tenancy/tenant-context.util';

/**
 * Centralized Socket.IO room naming helpers (docs/07-realtime-events.md §2 & §8).
 */
export const BOARD_ROOM = 'board';

function scopedRoom(name: string, workspaceId = TenantContext.get()?.workspaceId) {
  return workspaceId ? TenantContext.getNamespacedKey(name, workspaceId) : name;
}

export function boardRoom(): string {
  return scopedRoom(BOARD_ROOM);
}

export function supportRoom(workspaceId: string): string {
  return TenantContext.getNamespacedKey('support', workspaceId);
}

export function supportSessionRoom(workspaceId: string, id: string, version: number): string {
  return TenantContext.getNamespacedKey('support:' + id + ':' + version, workspaceId);
}

export function entitlementRoom(workspaceId: string): string {
  return TenantContext.getNamespacedKey('entitlements', workspaceId);
}

export function billingRoom(workspaceId: string): string {
  return TenantContext.getNamespacedKey('billing', workspaceId);
}

export function userRoom(userId: string): string {
  return scopedRoom(`user:${userId}`);
}

export function teamRoom(teamId: string): string {
  return scopedRoom(`team:${teamId}`);
}

export function ticketRoom(ticketId: string): string {
  return scopedRoom(`ticket:${ticketId}`);
}

export function contactRoom(contactId: string, workspaceId?: string): string {
  return scopedRoom(`contact:${contactId}`, workspaceId);
}
