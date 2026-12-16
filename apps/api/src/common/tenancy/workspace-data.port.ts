import type { Readable } from 'node:stream';

export const WORKSPACE_DATA = Symbol('WORKSPACE_DATA');
export interface WorkspaceDataPort {
  purge(now: Date): Promise<void>;
  buildArchive(exportId: string): Promise<void>;
  downloadArchive(exportId: string): Readable;
  deleteArchive(exportId: string): Promise<void>;
}
