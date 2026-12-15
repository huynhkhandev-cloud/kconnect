import { randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { access, mkdir, readdir, stat, statfs, unlink, writeFile } from 'node:fs/promises';
import { dirname, extname, relative, resolve, sep } from 'node:path';
import type { Readable } from 'node:stream';
import { Injectable } from '@nestjs/common';
import { AppConfigService } from '../../common/config/app-config.service';
import { AppError } from '../../common/errors/app-error.util';
import type {
  PutStorageFileInput,
  StoragePort,
  StoredFileDescriptor,
} from '../../common/storage/storage.port';

const SAFE_EXTENSION_RE = /^[a-z0-9]{1,10}$/;

@Injectable()
export class LocalDiskStorageAdapter implements StoragePort {
  private readonly baseDir: string;

  constructor(private readonly config: AppConfigService) {
    this.baseDir = resolve(this.config.get('UPLOAD_DIR'));
  }

  getBaseDir(): string {
    return this.baseDir;
  }

  resolveSafePath(relativePath: string): string {
    if (
      !relativePath ||
      relativePath.includes('\0') ||
      relativePath.startsWith('/') ||
      relativePath.startsWith('\\')
    ) {
      throw new AppError('validation_failed', 'Invalid storage path');
    }

    const normalizedSegments = relativePath.split(/[\\/]+/);
    if (normalizedSegments.some((seg) => seg === '..' || seg === '.')) {
      throw new AppError('validation_failed', 'Path traversal is not permitted');
    }

    const candidate = resolve(this.baseDir, relativePath);
    const rel = relative(this.baseDir, candidate);
    if (
      !rel ||
      rel.startsWith('..') ||
      rel.startsWith(sep) ||
      !(candidate === this.baseDir || candidate.startsWith(`${this.baseDir}${sep}`))
    ) {
      throw new AppError('validation_failed', 'Resolved storage path escapes upload root');
    }

    return candidate;
  }

  async put(input: PutStorageFileInput): Promise<StoredFileDescriptor> {
    const cleanExt = input.extension.replace(/^\./, '').toLowerCase();
    if (!SAFE_EXTENSION_RE.test(cleanExt)) {
      throw new AppError('invalid_file_type', 'Invalid file extension');
    }

    const now = input.now ?? new Date();
    const year = String(now.getUTCFullYear());
    const month = String(now.getUTCMonth() + 1).padStart(2, '0');
    const storedName = `${randomUUID()}.${cleanExt}`;
    const relativePath = `${year}/${month}/${storedName}`;
    const targetPath = this.resolveSafePath(relativePath);

    await mkdir(dirname(targetPath), { recursive: true });
    await writeFile(targetPath, input.data, { flag: 'wx' });

    return {
      driver: 'local_disk',
      storedName,
      relativePath,
    };
  }

  async get(relativePath: string): Promise<Readable> {
    const targetPath = this.resolveSafePath(relativePath);
    try {
      await access(targetPath);
    } catch {
      throw new AppError('not_found', 'Attachment file not found');
    }
    return createReadStream(targetPath);
  }

  async delete(relativePath: string): Promise<void> {
    const targetPath = this.resolveSafePath(relativePath);
    try {
      await unlink(targetPath);
    } catch (err: unknown) {
      const code = (err as { code?: string }).code;
      if (code !== 'ENOENT') {
        throw err;
      }
    }
  }

  url(attachmentId: string): string {
    return `/api/v1/files/${attachmentId}`;
  }

  async getDiskUsagePercent(): Promise<number | null> {
    try {
      await mkdir(this.baseDir, { recursive: true });
      const stats = await statfs(this.baseDir);
      if (stats.blocks <= 0) {
        return null;
      }
      const usedBlocks = stats.blocks - stats.bfree;
      return Math.round((usedBlocks / stats.blocks) * 10000) / 100;
    } catch {
      return null;
    }
  }

  /**
   * Lists all stored file relative paths under UPLOAD_DIR along with mtime (for orphan cleanup).
   */
  async listStoredFiles(): Promise<Array<{ relativePath: string; mtimeMs: number }>> {
    const results: Array<{ relativePath: string; mtimeMs: number }> = [];
    const walk = async (dir: string): Promise<void> => {
      let entries;
      try {
        entries = await readdir(dir, { withFileTypes: true });
      } catch (err: unknown) {
        if ((err as { code?: string }).code === 'ENOENT') {
          return;
        }
        throw err;
      }
      for (const entry of entries) {
        const full = resolve(dir, entry.name);
        if (entry.isDirectory()) {
          await walk(full);
        } else if (entry.isFile() && extname(entry.name).length > 1) {
          const info = await stat(full);
          const rel = relative(this.baseDir, full).split(sep).join('/');
          results.push({ relativePath: rel, mtimeMs: info.mtimeMs });
        }
      }
    };
    await walk(this.baseDir);
    return results;
  }
}
