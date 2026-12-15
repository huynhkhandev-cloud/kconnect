import { randomUUID } from 'node:crypto';
import { Inject, Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { AppConfigService } from '../../../common/config/app-config.service';
import {
  DOMAIN_EVENTS,
  type TicketIdleEvent,
} from '../../../common/events/domain-events.constants';
import { JOB_LOCK_PORT, type JobLockPort } from '../../../common/jobs/job-lock.port';
import { TICKET_REPOSITORY, type TicketRepository } from '../../tickets';
import { AutomationRulesService } from './automation-rules.service';

const IDLE_JOB_INTERVAL_MS = 5 * 60 * 1000;
const IDLE_LOCK_TTL_MS = 4 * 60 * 1000;
const IDLE_BATCH_LIMIT = 200;

@Injectable()
export class TicketIdleJob implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(TicketIdleJob.name);
  private readonly ownerId = `ticket-idle:${process.pid}:${randomUUID()}`;
  private timer: ReturnType<typeof setInterval> | null = null;

  constructor(
    private readonly config: AppConfigService,
    private readonly rulesService: AutomationRulesService,
    @Inject(TICKET_REPOSITORY)
    private readonly ticketRepo: TicketRepository,
    @Inject(JOB_LOCK_PORT)
    private readonly jobLock: JobLockPort,
    private readonly events: EventEmitter2,
  ) {}

  onModuleInit(): void {
    if (!this.config.get('ENABLE_SCHEDULED_JOBS')) {
      return;
    }
    this.timer = setInterval(() => {
      void this.runOnce();
    }, IDLE_JOB_INTERVAL_MS);
    this.timer.unref?.();
  }

  onModuleDestroy(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  async runOnce(now = new Date()): Promise<{ scanned: number; triggered: number }> {
    const acquired = await this.jobLock.acquire(
      'job:ticket_idle',
      this.ownerId,
      IDLE_LOCK_TTL_MS,
      now,
    );
    if (!acquired) {
      return { scanned: 0, triggered: 0 };
    }

    try {
      const idleRules = await this.rulesService.getActiveRulesForTrigger('ticket.idle');
      if (idleRules.length === 0) {
        return { scanned: 0, triggered: 0 };
      }

      const minIdleMinutes = Math.min(...idleRules.map((r) => Math.max(1, r.idleMinutes ?? 60)));
      const cutoff = new Date(now.getTime() - minIdleMinutes * 60_000);
      const candidates = await this.ticketRepo.findIdleTickets(cutoff, IDLE_BATCH_LIMIT);

      let triggered = 0;
      for (const ticket of candidates) {
        const idleMinutes = Math.floor((now.getTime() - ticket.lastMessageAt.getTime()) / 60_000);
        const event: TicketIdleEvent = {
          ticketId: ticket.id,
          idleMinutes,
          evaluatedAt: now,
          // Deduplicate per ticket + lastMessageAt timestamp so idle rules don't re-fire endlessly
          eventId: `idle:${ticket.id}:${ticket.lastMessageAt.toISOString()}`,
        };
        await this.events.emitAsync(DOMAIN_EVENTS.TICKET_IDLE, event);
        triggered += 1;
      }

      return { scanned: candidates.length, triggered };
    } catch (err) {
      this.logger.error({ err }, 'TicketIdleJob failed');
      return { scanned: 0, triggered: 0 };
    } finally {
      await this.jobLock.release('job:ticket_idle', this.ownerId);
    }
  }
}
