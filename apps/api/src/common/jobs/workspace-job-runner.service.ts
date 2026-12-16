import { randomUUID } from 'node:crypto';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { AppConfigService } from '../config/app-config.service';
import { TenantContext } from '../tenancy/tenant-context.util';
import { TENANT_LOOKUP_PORT, type TenantLookupPort } from '../tenancy/tenant-lookup.port';
import { JOB_LOCK_PORT, type JobLockPort } from './job-lock.port';

@Injectable()
export class WorkspaceJobRunner {
  private readonly logger = new Logger(WorkspaceJobRunner.name);
  constructor(
    private readonly config: AppConfigService,
    @Inject(TENANT_LOOKUP_PORT) private readonly tenants: TenantLookupPort,
    @Inject(JOB_LOCK_PORT) private readonly locks: JobLockPort,
  ) {}

  async run<T>(name: string, ttlMs: number, work: () => Promise<T>): Promise<T[]> {
    const reports: T[] = [];
    const execute = async () => {
      // Each invocation has a distinct owner, including overlapping ticks on one process.
      const owner = randomUUID();
      if (!(await this.locks.acquire(name, owner, ttlMs))) return;
      let renewing: Promise<void> | undefined;
      const timer = setInterval(
        () => {
          if (!this.locks.renew || renewing) return;
          renewing = this.locks
            .renew(name, owner, ttlMs)
            .then((held) => {
              if (!held)
                this.logger.error(
                  { name, workspaceId: TenantContext.get()?.workspaceId },
                  'Job lease expired',
                );
            })
            .catch((err: unknown) => this.logger.error({ name, err }, 'Could not renew job lease'))
            .finally(() => {
              renewing = undefined;
            });
        },
        Math.floor(ttlMs / 3),
      );
      timer.unref();
      try {
        reports.push(await work());
      } finally {
        clearInterval(timer);
        await renewing;
        await this.locks.release(name, owner);
      }
    };
    if (TenantContext.get() || !this.config.get('FEATURE_MULTI_TENANT')) {
      await execute();
      return reports;
    }
    const failures: unknown[] = [];
    await this.tenants.forEachJobWorkspace('Run scheduled job ' + name, async (workspaceId) => {
      try {
        await execute();
      } catch (err) {
        this.logger.error({ err, name, workspaceId }, 'Workspace job failed');
        failures.push(err);
      }
    });
    if (failures.length)
      throw new AggregateError(failures, name + ' failed in ' + failures.length + ' workspaces');
    return reports;
  }
}
