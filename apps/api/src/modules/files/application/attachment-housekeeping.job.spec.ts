import type { WorkspacesService } from '../../workspaces';
import { ATTACHMENT_ORPHAN_TTL_MS } from '@kconnect/shared';
import type { AppConfigService } from '../../../common/config/app-config.service';
import type { StoragePort } from '../../../common/storage/storage.port';
import type { AttachmentEntity } from '../domain/attachment.entity';
import type { AttachmentRepository } from '../domain/attachment.repository';
import type { JobLockRepository } from '../domain/job-lock.repository';
import { AttachmentHousekeepingJob } from './attachment-housekeeping.job';

describe('FR-TKT-006 / T1.7.4 AttachmentHousekeepingJob', () => {
  const now = new Date('2026-12-15T12:00:00.000Z');
  const staleDate = new Date(now.getTime() - ATTACHMENT_ORPHAN_TTL_MS - 60_000);
  const freshDate = new Date(now.getTime() - 60_000);

  function buildHarness(opts?: {
    lockAcquired?: boolean;
    diskUsagePercent?: number;
    staleRecords?: AttachmentEntity[];
    diskFiles?: Array<{ relativePath: string; mtimeMs: number }>;
    knownPaths?: Set<string>;
  }) {
    const deletedPaths: string[] = [];
    const softDeletedIds: string[] = [];
    let released = false;

    const remainingRecords = [...(opts?.staleRecords ?? [])];
    const remainingDisk = [...(opts?.diskFiles ?? [])];
    const knownPaths = opts?.knownPaths ?? new Set<string>();

    const attachments = {
      findUnattachedOlderThan: jest.fn(() => Promise.resolve([...remainingRecords])),
      softDelete: jest.fn((id: string) => {
        const idx = remainingRecords.findIndex((r) => r.id === id);
        if (idx === -1) return Promise.resolve(false);
        remainingRecords.splice(idx, 1);
        softDeletedIds.push(id);
        return Promise.resolve(true);
      }),
      existsByStoragePath: jest.fn((p: string) => Promise.resolve(knownPaths.has(p))),
    } as unknown as AttachmentRepository;

    const jobLocks: JobLockRepository = {
      acquire: jest.fn(() => Promise.resolve(opts?.lockAcquired ?? true)),
      release: jest.fn(() => {
        released = true;
        return Promise.resolve();
      }),
    };

    const storage: StoragePort = {
      put: jest.fn(),
      get: jest.fn(),
      delete: jest.fn((p: string) => {
        deletedPaths.push(p);
        const idx = remainingDisk.findIndex((f) => f.relativePath === p);
        if (idx !== -1) remainingDisk.splice(idx, 1);
        return Promise.resolve();
      }),
      url: jest.fn((id: string) => `/api/v1/files/${id}`),
      getDiskUsagePercent: jest.fn(() => Promise.resolve(opts?.diskUsagePercent ?? 45)),
      listStoredFiles: jest.fn(() => Promise.resolve([...remainingDisk])),
    };

    const config = {
      get: (key: string) => (key === 'ENABLE_SCHEDULED_JOBS' ? false : 'test'),
    } as unknown as AppConfigService;

    const workspaces = {
      forEachJobWorkspace: jest.fn((_reason: string, work: (id: string) => Promise<void>) =>
        work(''),
      ),
    } as unknown as WorkspacesService;
    const job = new AttachmentHousekeepingJob(attachments, jobLocks, storage, config, workspaces);
    return { job, deletedPaths, softDeletedIds, isReleased: () => released };
  }

  it('skips cleanly when another runner already holds the lock', async () => {
    const { job, deletedPaths, isReleased } = buildHarness({ lockAcquired: false });
    const report = await job.runOnce(now);
    expect(report.skippedDueToLock).toBe(true);
    expect(deletedPaths).toHaveLength(0);
    expect(isReleased()).toBe(false);
  });

  it('deletes stale unattached DB records & stale orphan disk files idempotently and flags >= 80% disk usage', async () => {
    const staleRecord: AttachmentEntity = {
      id: '6571a1f2c3d4e5f607182931',
      ticketId: null,
      messageId: null,
      originalName: 'temp.png',
      storedName: 'abc.png',
      mimeType: 'image/png',
      sizeBytes: 512,
      storageDriver: 'local_disk',
      storagePath: '2026/12/abc.png',
      sha256: 'deadbeef',
      uploadedByType: 'user',
      uploadedById: '6571a1f2c3d4e5f607182930',
      isScanned: false,
      deletedAt: null,
      createdAt: staleDate,
      updatedAt: staleDate,
    };

    const { job, deletedPaths, softDeletedIds, isReleased } = buildHarness({
      diskUsagePercent: 84.5,
      staleRecords: [staleRecord],
      diskFiles: [
        { relativePath: '2026/12/orphan-old.pdf', mtimeMs: staleDate.getTime() },
        { relativePath: '2026/12/orphan-fresh.pdf', mtimeMs: freshDate.getTime() },
        { relativePath: '2026/12/tracked-old.pdf', mtimeMs: staleDate.getTime() },
      ],
      knownPaths: new Set(['2026/12/tracked-old.pdf']),
    });

    const first = await job.runOnce(now);
    expect(first).toEqual({
      skippedDueToLock: false,
      deletedUnattachedCount: 1,
      deletedOrphanDiskCount: 1,
      diskUsagePercent: 84.5,
      diskAlertTriggered: true,
    });
    expect(deletedPaths).toEqual(['2026/12/abc.png', '2026/12/orphan-old.pdf']);
    expect(softDeletedIds).toEqual([staleRecord.id]);
    expect(isReleased()).toBe(true);

    // Safe idempotent re-run does nothing
    const second = await job.runOnce(now);
    expect(second.deletedUnattachedCount).toBe(0);
    expect(second.deletedOrphanDiskCount).toBe(0);
  });
});
