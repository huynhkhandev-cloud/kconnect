export const SUPPORT_SESSIONS = Symbol('SUPPORT_SESSIONS');

export type SupportMode = 'read_only' | 'elevated';

export interface SupportSession {
  id: string;
  workspaceId: string;
  actorId: string;
  role: 'support' | 'super_admin';
  familyHash: string;
  mode: SupportMode;
  reason: string;
  ticketRef?: string;
  version: number;
  startedAt: Date;
  expiresAt: Date;
  endedAt: Date | null;
}

export interface SupportSessionRepository {
  create(session: SupportSession): Promise<void>;
  find(id: string): Promise<SupportSession | null>;
  rotate(previous: SupportSession, expiresAt: Date, endedAt: Date | null): Promise<SupportSession>;
}
