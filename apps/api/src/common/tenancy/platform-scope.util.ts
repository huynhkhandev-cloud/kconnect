import { Logger } from '@nestjs/common';
import type { PlatformRole } from '@kconnect/shared';
import { AppError } from '../errors/app-error.util';
import { TENANCY_ASYNC_STORAGE, type PlatformScopeData } from './tenant-context.util';

export interface PlatformScopeAuditEntry {
  reason: string;
  actorUserId: string;
  actorRole: PlatformRole | 'system';
  workspaceIds?: string[];
  startedAt: string;
  durationMs: number;
  outcome: 'success' | 'error';
  errorMessage?: string;
}

export interface PlatformScopeAuditSink {
  record(entry: PlatformScopeAuditEntry): Promise<void> | void;
}

export interface PlatformScopeRunOptions {
  reason: string;
  actorUserId?: string;
  actorRole?: PlatformRole | 'system';
  workspaceIds?: string[];
}

const MAX_RECENT_ENTRIES = 200;
const MIN_REASON_LENGTH = 5;

const logger = new Logger('PlatformScope');
let registeredAuditSink: PlatformScopeAuditSink | null = null;
const recentEntries: PlatformScopeAuditEntry[] = [];

async function recordAudit(entry: PlatformScopeAuditEntry): Promise<void> {
  recentEntries.push(entry);
  if (recentEntries.length > MAX_RECENT_ENTRIES) {
    recentEntries.shift();
  }
  if (registeredAuditSink) {
    await registeredAuditSink.record(entry);
  } else {
    logger.log(
      JSON.stringify({
        event: 'platform_scope.access',
        actor_user_id: entry.actorUserId,
        actor_role: entry.actorRole,
        reason: entry.reason,
        workspace_ids: entry.workspaceIds ?? [],
        duration_ms: entry.durationMs,
        outcome: entry.outcome,
      }),
    );
  }
}

/**
 * Audited escape hatch for explicit cross-tenant platform operations (S6.1 / T6.1.3).
 * Tenant repositories refuse queries without TenantContext unless PlatformScope is active.
 */
export const PlatformScope = {
  setAuditSink(sink: PlatformScopeAuditSink | null): void {
    registeredAuditSink = sink;
  },

  getRecentEntries(): readonly PlatformScopeAuditEntry[] {
    return [...recentEntries];
  },

  clearRecentEntries(): void {
    recentEntries.length = 0;
  },

  async run<T>(
    reasonOrOptions: string | PlatformScopeRunOptions,
    fn: () => Promise<T> | T,
  ): Promise<T> {
    const opts: PlatformScopeRunOptions =
      typeof reasonOrOptions === 'string' ? { reason: reasonOrOptions } : reasonOrOptions;

    const reason = opts.reason?.trim() ?? '';
    if (reason.length < MIN_REASON_LENGTH) {
      throw new AppError(
        'validation_failed',
        `PlatformScope.run requires an audit reason of at least ${MIN_REASON_LENGTH} characters`,
      );
    }

    const scopeData: PlatformScopeData = {
      reason,
      actorUserId: opts.actorUserId ?? 'system',
      actorRole: opts.actorRole ?? 'system',
      workspaceIds: opts.workspaceIds,
      startedAt: new Date().toISOString(),
    };

    const startMs = Date.now();
    try {
      const result = await TENANCY_ASYNC_STORAGE.run({ platformScope: scopeData }, () => fn());
      await recordAudit({
        ...scopeData,
        durationMs: Date.now() - startMs,
        outcome: 'success',
      });
      return result;
    } catch (err) {
      await recordAudit({
        ...scopeData,
        durationMs: Date.now() - startMs,
        outcome: 'error',
        errorMessage: err instanceof Error ? err.message : String(err),
      });
      throw err;
    }
  },
};
