import type { PlatformRole } from '@kconnect/shared';

export const PLATFORM_REPOSITORY = Symbol('PLATFORM_REPOSITORY');

export interface AdminActor {
  id: string;
  role: PlatformRole | 'system';
  requestId: string;
  ip: string | null;
  userAgent: string | null;
  key?: string;
}

export interface AdminAction {
  actor: AdminActor;
  action: string;
  targetId: string;
  reason: string;
  input: unknown;
}

export interface AdminChange {
  before: unknown;
  after: Record<string, unknown>;
  workspaceId?: string | null;
  supportSessionId?: string;
  onCommit?: () => Promise<unknown>;
}

export interface AuditFilter {
  cursor?: string;
  includeCursor?: boolean;
  actor_user_id?: string;
  workspace_id?: string;
  action?: string;
  limit: number;
}

export interface PlatformRepository {
  execute(action: AdminAction, work: () => Promise<AdminChange>): Promise<Record<string, unknown>>;
  logRead(action: AdminAction): Promise<void>;
  audit(filter: AuditFilter): Promise<Record<string, unknown>[]>;
  elevate(userId: string, sid: string, until: Date): Promise<void>;
  hasElevation(userId: string, sid: string, now: Date): Promise<boolean>;
}
