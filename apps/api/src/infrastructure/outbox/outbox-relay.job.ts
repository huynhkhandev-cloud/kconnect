import { randomUUID } from 'node:crypto';
import {
  Inject,
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
  Optional,
} from '@nestjs/common';
import { AppConfigService } from '../../common/config/app-config.service';
import { JOB_LOCK_PORT, type JobLockPort } from '../../common/jobs/job-lock.port';
import { OutboxService } from './outbox.service';

const RELAY_INTERVAL_MS = 5_000;
const LOCK_TTL_MS = 10_000;

@Injectable()
export class OutboxRelayJob implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(OutboxRelayJob.name);
  private readonly ownerId = `outbox-relay-${randomUUID()}`;
  private timer: NodeJS.Timeout | null = null;

  constructor(
    private readonly config: AppConfigService,
    private readonly outboxService: OutboxService,
    @Optional()
    @Inject(JOB_LOCK_PORT)
    private readonly jobLock?: JobLockPort,
  ) {}

  onModuleInit(): void {
    if (!this.config.get('ENABLE_SCHEDULED_JOBS')) {
      return;
    }
    this.timer = setInterval(() => {
      void this.runOnce();
    }, RELAY_INTERVAL_MS);
    this.timer.unref();
  }

  onModuleDestroy(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  async runOnce(now: Date = new Date()): Promise<{ published: number; failed: number }> {
    if (this.jobLock) {
      const acquired = await this.jobLock.acquire(
        'domain_event_outbox_relay',
        this.ownerId,
        LOCK_TTL_MS,
        now,
      );
      if (!acquired) return { published: 0, failed: 0 };
    }

    try {
      return await this.outboxService.relayPendingBatch(now);
    } catch (err) {
      this.logger.error({ err }, 'Outbox relay poll failed');
      return { published: 0, failed: 0 };
    } finally {
      if (this.jobLock) {
        await this.jobLock.release('domain_event_outbox_relay', this.ownerId);
      }
    }
  }
}
