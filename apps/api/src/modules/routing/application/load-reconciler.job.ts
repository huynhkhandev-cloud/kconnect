import { randomUUID } from 'node:crypto';
import { Inject, Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { AppConfigService } from '../../../common/config/app-config.service';
import { JOB_LOCK_PORT, type JobLockPort } from '../../../common/jobs/job-lock.port';
import { TICKET_REPOSITORY, type TicketRepository } from '../../tickets';
import { USER_REPOSITORY, type UserRepository } from '../../users';

const JOB_NAME = 'routing_load_reconciler';
const LOCK_TTL_MS = 5 * 60 * 1000;
const SCHEDULE_INTERVAL_MS = 10 * 60 * 1000;

export interface LoadDriftEntry {
  userId: string;
  storedCount: number;
  actualCount: number;
}

export interface LoadReconcilerReport {
  skippedDueToLock: boolean;
  checkedUsers: number;
  drifts: LoadDriftEntry[];
}

@Injectable()
export class LoadReconcilerJob implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(LoadReconcilerJob.name);
  private readonly ownerId = `worker-${process.pid}-${randomUUID()}`;
  private intervalHandle: ReturnType<typeof setInterval> | null = null;

  constructor(
    @Inject(JOB_LOCK_PORT)
    private readonly jobLocks: JobLockPort,
    @Inject(USER_REPOSITORY)
    private readonly userRepo: UserRepository,
    @Inject(TICKET_REPOSITORY)
    private readonly ticketRepo: TicketRepository,
    private readonly config: AppConfigService,
  ) {}

  onModuleInit(): void {
    if (!this.config.get('ENABLE_SCHEDULED_JOBS') || this.config.get('NODE_ENV') === 'test') {
      return;
    }
    this.intervalHandle = setInterval(() => {
      void this.runOnce().catch((err: unknown) => {
        this.logger.error({ err }, 'Load reconciler job failed');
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

  async runOnce(now = new Date()): Promise<LoadReconcilerReport> {
    const acquired = await this.jobLocks.acquire(JOB_NAME, this.ownerId, LOCK_TTL_MS, now);
    if (!acquired) {
      return { skippedDueToLock: true, checkedUsers: 0, drifts: [] };
    }
    try {
      const [users, actualCounts] = await Promise.all([
        this.userRepo.findAllActiveAgents(),
        this.ticketRepo.countActiveTicketsByAssignee(),
      ]);

      const drifts: LoadDriftEntry[] = [];
      for (const user of users) {
        const actual = actualCounts.get(user.id) ?? 0;
        if (user.openTicketCount !== actual) {
          drifts.push({
            userId: user.id,
            storedCount: user.openTicketCount,
            actualCount: actual,
          });
          await this.userRepo.setOpenTicketCount(user.id, actual);
        }
      }

      if (drifts.length > 0) {
        this.logger.warn(
          { drift_count: drifts.length, drifts },
          'Load reconciler detected and healed open_ticket_count drift',
        );
      }

      return {
        skippedDueToLock: false,
        checkedUsers: users.length,
        drifts,
      };
    } finally {
      await this.jobLocks.release(JOB_NAME, this.ownerId);
    }
  }
}
