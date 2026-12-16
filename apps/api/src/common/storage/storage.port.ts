import type { Readable } from 'node:stream';

export const STORAGE_PORT = Symbol('STORAGE_PORT');

export interface PutStorageFileInput {
  extension: string;
  data: Buffer;
  now?: Date;
}

export interface StoredFileDescriptor {
  driver: 'local_disk' | 's3';
  storedName: string;
  relativePath: string;
}

export interface StoredFileEntry {
  relativePath: string;
  mtimeMs: number;
}

export interface StoragePort {
  put(input: PutStorageFileInput): Promise<StoredFileDescriptor>;
  get(relativePath: string): Promise<Readable>;
  delete(relativePath: string): Promise<void>;
  url(attachmentId: string): string;
  getDiskUsagePercent(): Promise<number | null>;
  purgeWorkspaceFiles?(): Promise<void>;
  listStoredFiles?(): Promise<StoredFileEntry[]>;
}
