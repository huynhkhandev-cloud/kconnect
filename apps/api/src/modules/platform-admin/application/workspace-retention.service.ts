import { MetricsService } from '../../../common/observability/metrics.service';
import { randomUUID } from 'node:crypto';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { AppError } from '../../../common/errors/app-error.util';
import { MAIL_PORT, type MailPort } from '../../../common/mail/mail.port';
import { runInWorkspaceJob } from '../../../common/tenancy/tenant-context.util';
import {
  WORKSPACE_DATA,
  type WorkspaceDataPort,
} from '../../../common/tenancy/workspace-data.port';
import {
  BILLING_CATALOG_REPOSITORY,
  DEFAULT_FREE_PLAN_CODE,
  EntitlementService,
  type BillingCatalogRepository,
} from '../../billing';
import { USER_REPOSITORY, type UserRepository } from '../../users';
import {
  WORKSPACE_REPOSITORY,
  type WorkspaceEntity,
  type WorkspaceRepository,
} from '../../workspaces';
import {
  PLATFORM_REPOSITORY,
  type AdminActor,
  type PlatformRepository,
} from '../domain/platform.repository';
import {
  WORKSPACE_EXPORTS,
  type WorkspaceExportRepository,
} from '../domain/workspace-export.repository';

const WEEK = 7 * 86400000;

function system(key: string): AdminActor {
  return { id: 'system', role: 'system', requestId: randomUUID(), ip: null, userAgent: null, key };
}

@Injectable()
export class WorkspaceRetentionService {
  private readonly logger = new Logger(WorkspaceRetentionService.name);
  constructor(
    private readonly metrics: MetricsService,
    @Inject(PLATFORM_REPOSITORY) private readonly audit: PlatformRepository,
    @Inject(WORKSPACE_REPOSITORY) private readonly workspaces: WorkspaceRepository,
    @Inject(WORKSPACE_EXPORTS) private readonly exports: WorkspaceExportRepository,
    @Inject(WORKSPACE_DATA) private readonly data: WorkspaceDataPort,
    @Inject(BILLING_CATALOG_REPOSITORY) private readonly catalog: BillingCatalogRepository,
    @Inject(USER_REPOSITORY) private readonly users: UserRepository,
    @Inject(MAIL_PORT) private readonly mail: MailPort,
    private readonly entitlements: EntitlementService,
  ) {}

  async purgeDue(now: Date) {
    for await (const id of this.workspaces.dueForPurge(now)) {
      try {
        if (!(await this.workspaces.beginPurge(id, now))) continue;
        await runInWorkspaceJob(id, async () => {
          for (;;) {
            const jobs = await this.exports.forWorkspace(id);
            if (!jobs.length) break;
            for (const job of jobs) {
              for (const archiveId of job.archiveIds) await this.data.deleteArchive(archiveId);
              await this.exports.remove(job.id);
            }
          }
          await this.data.purge(now);
        });
        await this.audit.execute(
          {
            actor: system('purge:' + id),
            action: 'workspaces.purge',
            targetId: id,
            reason: 'Workspace deletion grace period elapsed',
            input: {},
          },
          async () => {
            if (!(await this.workspaces.finishPurge(id, now)))
              throw new AppError('version_conflict', 'Purge job superseded');
            return { workspaceId: id, before: { status: 'deleted' }, after: { purged_at: now } };
          },
        );
        this.entitlements.invalidateCache(id);
      } catch (error) {
        this.metrics.recordBillingEvent('purge_failure');
        this.logger.error('Workspace purge will retry for ' + id, error);
      }
    }
  }

  async processInactivity(now: Date) {
    const cutoff = new Date(now);
    cutoff.setUTCFullYear(now.getUTCFullYear() - 1);
    const free = await this.catalog.findPlanByCode(DEFAULT_FREE_PLAN_CODE);
    if (!free) return;
    for await (const ws of this.workspaces.inactiveWorkspaces(
      cutoff,
      new Date(now.getTime() - WEEK),
    )) {
      try {
        if (!(await this.eligible(ws, cutoff, free.id))) continue;
        if (ws.inactivityReminderAt) {
          await this.archive(ws, now, cutoff, free.id);
        } else {
          await this.warn(ws, now, cutoff, free.id);
        }
      } catch (error) {
        this.logger.error('Inactivity processing will retry for ' + ws.id, error);
      }
    }
  }

  private async eligible(ws: WorkspaceEntity, cutoff: Date, planId: string) {
    if (
      ws.status !== 'active' ||
      ws.createdAt > cutoff ||
      (ws.lastLoginAt && ws.lastLoginAt > cutoff) ||
      (ws.inactivityResetAt && ws.inactivityResetAt > cutoff)
    )
      return false;
    const subscription = await this.catalog.findSubscriptionByWorkspaceId(ws.id);
    if (subscription) {
      if (
        subscription.planId !== planId ||
        subscription.status !== 'active' ||
        subscription.pendingChange
      )
        return false;
    } else if (ws.planId !== planId) return false;
    // Workspaces created before per-workspace login tracking use a conservative fallback.
    if (!ws.lastLoginAt) {
      const members = await this.workspaces.listMembersByWorkspace(ws.id);
      const users = await this.users.findByIds(members.map((m) => m.userId));
      if (users.some((user) => user.lastLoginAt && user.lastLoginAt > cutoff)) return false;
    }
    return true;
  }

  private async warn(ws: WorkspaceEntity, now: Date, cutoff: Date, planId: string) {
    const owner = await this.users.findById(ws.ownerUserId);
    if (!owner) return;
    const days = ws.inactivityWarningAt ? 7 : 14;
    const vi = ws.locale === 'vi';
    await this.mail.send({
      to: owner.email,
      subject: vi
        ? 'KConnect sẽ lưu trữ workspace sau ' + days + ' ngày'
        : 'KConnect workspace archive in ' + days + ' days',
      text: vi
        ? 'Workspace “' +
          ws.name +
          '” chưa có lượt đăng nhập trong 12 tháng. Hãy đăng nhập vào workspace trong ' +
          days +
          ' ngày tới để tiếp tục sử dụng. Sau khi lưu trữ, dữ liệu vẫn được giữ và bạn có thể liên hệ hỗ trợ để khôi phục.'
        : 'No one has signed in to “' +
          ws.name +
          '” for 12 months. Sign in to this workspace within ' +
          days +
          ' days to keep it active. Archived data is retained and support can restore access.',
    });
    // A delivery failure must never advance the archive deadline. Recheck activity after network I/O.
    const current = await this.workspaces.findWorkspaceById(ws.id);
    if (
      !current ||
      current.ownerUserId !== ws.ownerUserId ||
      !(await this.eligible(current, cutoff, planId))
    )
      return;
    if (
      current.inactivityWarningAt?.getTime() !== ws.inactivityWarningAt?.getTime() ||
      current.inactivityReminderAt
    )
      return;
    await this.workspaces.updateWorkspace(
      ws.id,
      ws.inactivityWarningAt ? { inactivityReminderAt: now } : { inactivityWarningAt: now },
    );
  }

  private async archive(ws: WorkspaceEntity, now: Date, cutoff: Date, planId: string) {
    const reason = 'Free workspace inactive for twelve months after two warnings';
    await this.audit.execute(
      {
        actor: system('archive:' + ws.id + ':' + ws.inactivityReminderAt?.getTime()),
        action: 'workspaces.archive',
        targetId: ws.id,
        reason,
        input: {},
      },
      async () => {
        const current = await this.workspaces.findWorkspaceById(ws.id);
        if (
          !current?.inactivityWarningAt ||
          !current.inactivityReminderAt ||
          current.inactivityReminderAt.getTime() < current.inactivityWarningAt.getTime() + WEEK ||
          current.inactivityReminderAt.getTime() + WEEK > now.getTime() ||
          !(await this.eligible(current, cutoff, planId))
        ) {
          throw new AppError('version_conflict', 'Workspace activity changed');
        }
        const archived = await this.workspaces.updateWorkspace(ws.id, {
          archivedAt: now,
          status: 'suspended',
          suspendedAt: now,
          suspendedReason: reason,
        });
        if (!archived) throw new AppError('version_conflict', 'Workspace changed');
        return {
          workspaceId: ws.id,
          before: { status: ws.status },
          after: { status: archived.status, archived_at: now },
        };
      },
    );
    this.entitlements.invalidateCache(ws.id);
  }
}
