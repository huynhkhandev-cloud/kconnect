import { WorkspacesService } from '../../workspaces';
import { randomUUID } from 'node:crypto';
import { Inject, Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ATTACHMENT_ORPHAN_TTL_MS } from '@kconnect/shared';
import { AppConfigService } from '../../../common/config/app-config.service';
import { STORAGE_PORT, type StoragePort } from '../../../common/storage/storage.port';
import { ATTACHMENT_REPOSITORY, type AttachmentRepository } from '../domain/attachment.repository';
import { JOB_LOCK_REPOSITORY, type JobLockRepository } from '../domain/job-lock.repository';

const JOB_NAME = 'attachment_orphan_cleanup';
const LOCK_TTL_MS = 10 * 60 * 1000;
const SCHEDULE_INTERVAL_MS = 60 * 60 * 1000;
const BATCH_LIMIT = 200;
const DISK_ALERT_THRESHOLD_PERCENT = 80;

export interface AttachmentHousekeepingReport {
  skippedDueToLock: boolean;
  deletedUnattachedCount: number;
  deletedOrphanDiskCount: number;
  diskUsagePercent: number | null;
  diskAlertTriggered: boolean;
}

@Injectable()
export class AttachmentHousekeepingJob implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(AttachmentHousekeepingJob.name);
  private readonly ownerId = `worker-${process.pid}-${randomUUID()}`;
  private intervalHandle: ReturnType<typeof setInterval> | null = null;

  constructor(
    @Inject(ATTACHMENT_REPOSITORY)
    private readonly attachments: AttachmentRepository,
    @Inject(JOB_LOCK_REPOSITORY)
    private readonly jobLocks: JobLockRepository,
    @Inject(STORAGE_PORT)
    private readonly storage: StoragePort,
    private readonly config: AppConfigService,
    private readonly workspaces: WorkspacesService,
  ) {}

  onModuleInit(): void {
    if (!this.config.get('ENABLE_SCHEDULED_JOBS') || this.config.get('NODE_ENV') === 'test') {
      return;
    }
    this.intervalHandle = setInterval(() => {
      void this.runOnce().catch((err: unknown) => {
        this.logger.error({ err }, 'Attachment housekeeping job failed');
      });
    }, SCHEDULE_INTERVAL_MS);
    this.intervalHandle.unref?.();
  }

  onModuleDestroy(): void {
    if (this.intervalHandle) {
      clearInterval(this.intervalHandle);
      this.intervalHandle = null;
    }
  }

  async runOnce(now = new Date()): Promise<AttachmentHousekeepingReport> {
    const acquired = await this.jobLocks.acquire(JOB_NAME, this.ownerId, LOCK_TTL_MS, now);
    if (!acquired) {
      return {
        skippedDueToLock: true,
        deletedUnattachedCount: 0,
        deletedOrphanDiskCount: 0,
        diskUsagePercent: null,
        diskAlertTriggered: false,
      };
    }

    try {
      const cutoff = new Date(now.getTime() - ATTACHMENT_ORPHAN_TTL_MS);
      let deletedUnattachedCount = 0;

      let deletedOrphanDiskCount = 0;
      const files = (await this.storage.listStoredFiles?.()) ?? [];
      const groups = new Map<string, string[]>();
      for (const entry of files) {
        if (entry.mtimeMs >= cutoff.getTime()) continue;
        const prefix = entry.relativePath.split('/')[0] ?? '';
        const group = /^[0-9a-f]{24}$/i.test(prefix) ? prefix : '';
        const paths = groups.get(group) ?? [];
        paths.push(entry.relativePath);
        groups.set(group, paths);
      }
      const clean = async (workspaceId: string) => {
        const staleUnattached = await this.attachments.findUnattachedOlderThan(cutoff, BATCH_LIMIT);
        const removed = new Set<string>();
        for (const record of staleUnattached) {
          if (await this.attachments.softDelete(record.id, now)) {
            await this.storage.delete(record.storagePath);
            removed.add(record.storagePath);
            deletedUnattachedCount++;
          }
        }
        for (const path of groups.get(workspaceId) ?? []) {
          if (!removed.has(path) && !(await this.attachments.existsByStoragePath(path))) {
            await this.storage.delete(path);
            deletedOrphanDiskCount++;
          }
        }
      };
      await this.workspaces.forEachJobWorkspace('Clean up orphan attachments', clean);
      if (!this.config.get('FEATURE_MULTI_TENANT')) await clean('');

      const diskUsagePercent = await this.storage.getDiskUsagePercent();
      const diskAlertTriggered =
        diskUsagePercent !== null && diskUsagePercent >= DISK_ALERT_THRESHOLD_PERCENT;
      if (diskAlertTriggered) {
        this.logger.warn(
          { disk_usage_percent: diskUsagePercent, threshold: DISK_ALERT_THRESHOLD_PERCENT },
          'Upload storage disk usage exceeded alert threshold',
        );
      }

      return {
        skippedDueToLock: false,
        deletedUnattachedCount,
        deletedOrphanDiskCount,
        diskUsagePercent,
        diskAlertTriggered,
      };
    } finally {
      await this.jobLocks.release(JOB_NAME, this.ownerId);
    }
  }
}
