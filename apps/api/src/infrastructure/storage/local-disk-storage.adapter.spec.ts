import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AppConfigService } from '../../common/config/app-config.service';
import { AppError } from '../../common/errors/app-error.util';
import { LocalDiskStorageAdapter } from './local-disk-storage.adapter';

async function streamToBuffer(stream: NodeJS.ReadableStream): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of stream) {
    chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : Buffer.from(chunk));
  }
  return Buffer.concat(chunks);
}

describe('FR-TKT-006 / T1.7.1 LocalDiskStorageAdapter', () => {
  let uploadDir: string;
  let adapter: LocalDiskStorageAdapter;

  beforeEach(async () => {
    uploadDir = await mkdtemp(join(tmpdir(), 'kconnect-storage-test-'));
    const config = {
      get: (key: string) => (key === 'UPLOAD_DIR' ? uploadDir : undefined),
    } as unknown as AppConfigService;
    adapter = new LocalDiskStorageAdapter(config);
  });

  afterEach(async () => {
    await rm(uploadDir, { recursive: true, force: true });
  });

  it('stores files under yyyy/mm/<uuid>.<ext>, streams them back, and tolerates deleting missing files', async () => {
    const fixedDate = new Date('2026-04-15T12:00:00.000Z');
    const payload = Buffer.from('hello attachment bytes');
    const stored = await adapter.put({ extension: 'txt', data: payload, now: fixedDate });

    expect(stored.driver).toBe('local_disk');
    expect(stored.relativePath).toMatch(/^2026\/04\/[0-9a-f-]+\.txt$/);
    expect(adapter.url('6571a1f2c3d4e5f607182930')).toBe('/api/v1/files/6571a1f2c3d4e5f607182930');

    const stream = await adapter.get(stored.relativePath);
    const readBack = await streamToBuffer(stream);
    expect(readBack.equals(payload)).toBe(true);

    const listed = await adapter.listStoredFiles();
    expect(listed.map((f) => f.relativePath)).toContain(stored.relativePath);

    await adapter.delete(stored.relativePath);
    // Re-deleting an already missing file must be idempotent (no error)
    await expect(adapter.delete(stored.relativePath)).resolves.toBeUndefined();
    await expect(adapter.get(stored.relativePath)).rejects.toThrow(AppError);
  });

  it('rejects all path traversal and absolute path attempts', async () => {
    const maliciousPaths = [
      '../secret.txt',
      '../../etc/passwd',
      '2026/04/../../outside.txt',
      '/etc/passwd',
      '\\windows\\system32\\config',
      '2026/04/file.txt\0.png',
      './file.txt',
      '',
    ];

    for (const badPath of maliciousPaths) {
      expect(() => adapter.resolveSafePath(badPath)).toThrow(AppError);
      await expect(adapter.get(badPath)).rejects.toThrow(AppError);
      await expect(adapter.delete(badPath)).rejects.toThrow(AppError);
    }

    const usage = await adapter.getDiskUsagePercent();
    expect(usage === null || (usage >= 0 && usage <= 100)).toBe(true);
  });
});
