import { AsyncLocalStorage } from 'node:async_hooks';
import type { PlatformRole, WorkspaceRole, WorkspaceStatus } from '@kconnect/shared';
import { AppError } from '../errors/app-error.util';

export type TenantContextSource = 'http' | 'socket' | 'job' | 'event' | 'widget' | 'system';

export interface TenantContextData {
  workspaceId: string;
  workspaceSlug?: string;
  publicChannelToken?: string;
  workspaceStatus?: WorkspaceStatus;
  actorUserId?: string;
  workspaceRole?: WorkspaceRole;
  source: TenantContextSource;
  impersonatedBy?: string;
  supportSessionId?: string;
  supportMode?: 'read_only' | 'elevated';
}

export interface PlatformScopeData {
  reason: string;
  actorUserId: string;
  actorRole: PlatformRole | 'system';
  workspaceIds?: string[];
  startedAt: string;
}

export interface TenancyAsyncStore {
  tenant?: TenantContextData;
  platformScope?: PlatformScopeData;
}

const tenancyStorage = new AsyncLocalStorage<TenancyAsyncStore>();

export const TENANCY_ASYNC_STORAGE = tenancyStorage;

/**
 * AsyncLocalStorage-backed tenant context (S6.1 / T6.1.1, docs/17-saas-multitenancy.md §2).
 * Resolved once per HTTP request, socket connection, job, or event listener.
 */
export const TenantContext = {
  run<T>(ctx: TenantContextData, fn: () => T): T {
    if (!ctx.workspaceId || !ctx.workspaceId.trim()) {
      throw new AppError(
        'tenant_context_missing',
        'workspaceId is required to enter TenantContext',
      );
    }
    const normalized: TenantContextData = {
      ...ctx,
      workspaceId: ctx.workspaceId.trim(),
    };
    return tenancyStorage.run({ tenant: normalized }, fn);
  },

  get(): TenantContextData | undefined {
    return tenancyStorage.getStore()?.tenant;
  },

  require(): TenantContextData {
    const ctx = tenancyStorage.getStore()?.tenant;
    if (!ctx) {
      throw new AppError('tenant_context_missing', 'Tenant context is required for this operation');
    }
    return ctx;
  },

  requireWorkspaceId(): string {
    return this.require().workspaceId;
  },

  isPlatformScopeActive(): boolean {
    return Boolean(tenancyStorage.getStore()?.platformScope);
  },

  getPlatformScope(): PlatformScopeData | undefined {
    return tenancyStorage.getStore()?.platformScope;
  },

  getRoomPrefix(workspaceId?: string): string {
    const id = workspaceId ?? this.requireWorkspaceId();
    return `ws:${id}:`;
  },

  getNamespacedKey(suffix: string, workspaceId?: string): string {
    const id = workspaceId ?? this.requireWorkspaceId();
    return `ws:${id}:${suffix}`;
  },
};

/**
 * Wraps an event listener so any domain event carrying `workspace_id` executes
 * inside a fresh TenantContext without leaking across async boundaries.
 */
export function runWithEventTenantContext<T>(
  payload: { workspace_id?: string | null },
  fn: () => T,
): T {
  const workspaceId = payload.workspace_id?.trim();
  if (!workspaceId) {
    throw new AppError(
      'tenant_context_missing',
      'Domain event payload is missing workspace_id for tenant-scoped listener',
    );
  }
  return TenantContext.run({ workspaceId, source: 'event' }, fn);
}

/**
 * Runs a background job handler inside an explicit workspace TenantContext.
 */
export function runInWorkspaceJob<T>(workspaceId: string, fn: () => T): T {
  return TenantContext.run({ workspaceId, source: 'job' }, fn);
}

/**
 * Runs a Socket.IO handler inside a socket-resolved TenantContext.
 */
export function runWithSocketTenantContext<T>(
  input: {
    workspaceId: string;
    actorUserId?: string;
    workspaceRole?: WorkspaceRole;
    source?: 'socket' | 'widget';
  },
  fn: () => T,
): T {
  return TenantContext.run(
    {
      workspaceId: input.workspaceId,
      actorUserId: input.actorUserId,
      workspaceRole: input.workspaceRole,
      source: input.source ?? 'socket',
    },
    fn,
  );
}
