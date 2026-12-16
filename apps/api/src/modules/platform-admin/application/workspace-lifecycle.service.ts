import { WorkspaceRetentionService } from './workspace-retention.service';
import { randomUUID } from 'node:crypto';
import {
  Inject,
  Injectable,
  Logger,
  type OnModuleInit,
  type OnModuleDestroy,
} from '@nestjs/common';
import { AppConfigService } from '../../../common/config/app-config.service';
import { AppError } from '../../../common/errors/app-error.util';
import { JOB_LOCK_PORT, type JobLockPort } from '../../../common/jobs/job-lock.port';
import { TenantContext, runInWorkspaceJob } from '../../../common/tenancy/tenant-context.util';
import { PlatformScope } from '../../../common/tenancy/platform-scope.util';
import {
  WORKSPACE_DATA,
  type WorkspaceDataPort,
} from '../../../common/tenancy/workspace-data.port';
import { WORKSPACE_REPOSITORY, type WorkspaceRepository } from '../../workspaces';
import {
  PLATFORM_REPOSITORY,
  type AdminActor,
  type PlatformRepository,
} from '../domain/platform.repository';
import {
  WORKSPACE_EXPORTS,
  type WorkspaceExport,
  type WorkspaceExportRepository,
} from '../domain/workspace-export.repository';

const DAY_MS = 86400000;
const LOCK = 'platform:workspace_lifecycle';
const LEASE_MS = 30 * 60_000;

function summary(job: WorkspaceExport) {
  return {
    id: job.id,
    workspace_id: job.workspaceId,
    status: job.status,
    created_at: job.createdAt,
    expires_at: job.expiresAt,
  };
}

@Injectable()
export class WorkspaceLifecycleService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(WorkspaceLifecycleService.name);
  private timer?: NodeJS.Timeout;
  private nextInactivityCheck = 0;
  constructor(
    private readonly config: AppConfigService,
    private readonly retention: WorkspaceRetentionService,
    @Inject(JOB_LOCK_PORT) private readonly locks: JobLockPort,
    @Inject(PLATFORM_REPOSITORY) private readonly audit: PlatformRepository,
    @Inject(WORKSPACE_REPOSITORY) private readonly workspaces: WorkspaceRepository,
    @Inject(WORKSPACE_EXPORTS) private readonly exports: WorkspaceExportRepository,
    @Inject(WORKSPACE_DATA) private readonly data: WorkspaceDataPort,
  ) {}

  onModuleInit() {
    if (!this.config.get('ENABLE_SCHEDULED_JOBS') || this.config.isTest) return;
    this.timer = setInterval(() => {
      void this.runOnce(new Date(), Date.now() >= this.nextInactivityCheck).catch(
        (error: unknown) => this.logger.error('Workspace lifecycle worker failed', error),
      );
    }, 15000);
    this.timer.unref();
  }

  onModuleDestroy() {
    clearInterval(this.timer);
  }

  private async requireWorkspace(id: string) {
    const workspace = await this.workspaces.findWorkspaceById(id);
    if (!workspace || workspace.status === 'deleted')
      throw new AppError('workspace_not_found', 'Workspace not found');
    return workspace;
  }

  enqueue(actor: AdminActor, workspaceId: string, reason: string) {
    return this.audit.execute(
      { actor, action: 'workspaces.export', targetId: workspaceId, reason, input: {} },
      async () => {
        await this.requireWorkspace(workspaceId);
        const job = await this.exports.enqueue(workspaceId, actor.id);
        return { before: null, after: summary(job), workspaceId };
      },
    );
  }

  private async lookup(actor: AdminActor, workspaceId: string, id: string) {
    await this.requireWorkspace(workspaceId);
    const job = await this.exports.find(id, workspaceId, actor.id);
    if (!job || (job.expiresAt && job.expiresAt <= new Date()))
      throw new AppError('not_found', 'Export not found');
    return job;
  }

  async status(actor: AdminActor, workspaceId: string, id: string) {
    return summary(await this.lookup(actor, workspaceId, id));
  }

  async download(actor: AdminActor, workspaceId: string, id: string) {
    const job = await this.lookup(actor, workspaceId, id);
    const [archiveId] = job.archiveIds;
    if (job.status !== 'ready' || !archiveId)
      throw new AppError('version_conflict', 'Export is not ready');
    return TenantContext.run({ workspaceId, source: 'http', actorUserId: actor.id }, () =>
      this.data.downloadArchive(archiveId),
    );
  }

  async runOnce(now = new Date(), checkInactivity = true) {
    const owner = randomUUID();
    if (!(await this.locks.acquire(LOCK, owner, LEASE_MS, now))) return;
    try {
      await PlatformScope.run('Process workspace lifecycle jobs', async () => {
        await this.retention.purgeDue(now);
        if (checkInactivity) {
          await this.retention.processInactivity(now);
          this.nextInactivityCheck = now.getTime() + 3600_000;
        }
        for (const job of await this.exports.expired(now)) await this.discard(job);
        for (let remaining = 10; remaining > 0; remaining--) {
          const job = await this.exports.claim(now, new Date(now.getTime() - LEASE_MS));
          if (!job) break;
          await runInWorkspaceJob(job.workspaceId, () => this.build(job, now));
        }
      });
    } finally {
      await this.locks.release(LOCK, owner);
    }
  }

  private async discard(job: WorkspaceExport) {
    for (const id of job.archiveIds) await this.data.deleteArchive(id);
    await this.exports.remove(job.id);
  }

  private async build(job: WorkspaceExport, now: Date) {
    const [archiveId, ...previous] = job.archiveIds;
    if (!archiveId) throw new Error('Export claim missing archive id');
    const expiry = new Date(now.getTime() + DAY_MS);
    try {
      for (const id of previous) await this.data.deleteArchive(id);
      await this.requireWorkspace(job.workspaceId);
      await this.data.buildArchive(archiveId);
    } catch (error) {
      this.logger.error('Workspace export failed for job ' + job.id, error);
      await this.data.deleteArchive(archiveId);
      await this.exports.complete(job.id, archiveId, 'failed', expiry);
      return;
    }
    if (!(await this.exports.complete(job.id, archiveId, 'ready', expiry))) {
      await this.data.deleteArchive(archiveId);
    }
  }
}
