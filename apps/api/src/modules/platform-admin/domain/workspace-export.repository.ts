export const WORKSPACE_EXPORTS = Symbol('WORKSPACE_EXPORTS');

export interface WorkspaceExport {
  id: string;
  workspaceId: string;
  requestedBy: string;
  status: 'queued' | 'running' | 'ready' | 'failed';
  archiveIds: string[];
  createdAt: Date;
  expiresAt: Date | null;
}

export interface WorkspaceExportRepository {
  enqueue(workspaceId: string, requestedBy: string): Promise<WorkspaceExport>;
  find(id: string, workspaceId: string, requestedBy: string): Promise<WorkspaceExport | null>;
  claim(now: Date, staleBefore: Date): Promise<WorkspaceExport | null>;
  complete(
    id: string,
    archiveId: string,
    status: 'ready' | 'failed',
    expiresAt: Date,
  ): Promise<boolean>;
  expired(now: Date): Promise<WorkspaceExport[]>;
  forWorkspace(workspaceId: string): Promise<WorkspaceExport[]>;
  remove(id: string): Promise<void>;
}
