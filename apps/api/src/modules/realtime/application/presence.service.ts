import { Inject, Injectable, OnModuleDestroy } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import type { UserAvailability } from '@kconnect/shared';
import {
  DOMAIN_EVENTS,
  type UserPresenceChangedEvent,
} from '../../../common/events/domain-events.constants';
import {
  TEAM_MEMBERSHIP_LOOKUP,
  type TeamMembershipLookupPort,
} from '../../../common/auth/team-membership-lookup.port';
import { USER_REPOSITORY, type UserRepository } from '../../users';

export const DEFAULT_DISCONNECT_GRACE_MS = 60_000;
export const DEFAULT_HEARTBEAT_STALE_MS = 90_000;

@Injectable()
export class PresenceService implements OnModuleDestroy {
  private readonly socketsByUser = new Map<string, Set<string>>();
  private readonly lastHeartbeatByUser = new Map<string, number>();
  private readonly graceTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private disconnectGraceMs = DEFAULT_DISCONNECT_GRACE_MS;

  constructor(
    @Inject(USER_REPOSITORY)
    private readonly userRepo: UserRepository,
    @Inject(TEAM_MEMBERSHIP_LOOKUP)
    private readonly teamLookup: TeamMembershipLookupPort,
    private readonly events: EventEmitter2,
  ) {}

  setDisconnectGraceMsForTest(graceMs: number): void {
    this.disconnectGraceMs = graceMs;
  }

  onModuleDestroy(): void {
    for (const timer of this.graceTimers.values()) {
      clearTimeout(timer);
    }
    this.graceTimers.clear();
    this.socketsByUser.clear();
    this.lastHeartbeatByUser.clear();
  }

  async onAgentConnect(userId: string, socketId: string, now = new Date()): Promise<void> {
    const existingTimer = this.graceTimers.get(userId);
    if (existingTimer) {
      clearTimeout(existingTimer);
      this.graceTimers.delete(userId);
    }

    let sockets = this.socketsByUser.get(userId);
    if (!sockets) {
      sockets = new Set<string>();
      this.socketsByUser.set(userId, sockets);
    }
    sockets.add(socketId);
    this.lastHeartbeatByUser.set(userId, now.getTime());

    const user = await this.userRepo.findById(userId);
    if (!user || user.status !== 'active') {
      return;
    }

    // Preserve manual 'busy'; otherwise bring offline user online on connect (docs/07 §7)
    if (user.availability === 'offline') {
      const updated = await this.userRepo.updateAvailability(userId, 'online', now);
      if (updated) {
        this.emitPresenceChanged(userId, 'offline', 'online', now);
      }
    }
  }

  onAgentDisconnect(userId: string, socketId: string): void {
    const sockets = this.socketsByUser.get(userId);
    if (!sockets) {
      return;
    }
    sockets.delete(socketId);
    if (sockets.size > 0) {
      return;
    }

    this.socketsByUser.delete(userId);
    const existingTimer = this.graceTimers.get(userId);
    if (existingTimer) {
      clearTimeout(existingTimer);
    }

    const timer = setTimeout(() => {
      this.graceTimers.delete(userId);
      void this.markUserOfflineIfDisconnected(userId);
    }, this.disconnectGraceMs);
    timer.unref?.();
    this.graceTimers.set(userId, timer);
  }

  onHeartbeat(userId: string, nowMs = Date.now()): void {
    if (this.socketsByUser.has(userId)) {
      this.lastHeartbeatByUser.set(userId, nowMs);
    }
  }

  async reapStaleConnections(
    staleAfterMs = DEFAULT_HEARTBEAT_STALE_MS,
    nowMs = Date.now(),
  ): Promise<string[]> {
    const reaped: string[] = [];
    for (const [userId, lastBeat] of this.lastHeartbeatByUser.entries()) {
      if (nowMs - lastBeat > staleAfterMs) {
        this.socketsByUser.delete(userId);
        this.lastHeartbeatByUser.delete(userId);
        const timer = this.graceTimers.get(userId);
        if (timer) {
          clearTimeout(timer);
          this.graceTimers.delete(userId);
        }
        await this.markUserOfflineIfDisconnected(userId, new Date(nowMs));
        reaped.push(userId);
      }
    }
    return reaped;
  }

  isUserConnected(userId: string): boolean {
    const sockets = this.socketsByUser.get(userId);
    return Boolean(sockets && sockets.size > 0);
  }

  getConnectedUserIds(): string[] {
    return Array.from(this.socketsByUser.keys());
  }

  async hasOnlineAgentForTeam(teamId: string | null): Promise<boolean> {
    if (teamId) {
      const userIds = await this.teamLookup.findUserIdsByTeamId(teamId);
      if (userIds.length === 0) {
        return false;
      }
      const users = await this.userRepo.findByIds(userIds);
      return users.some((u) => u.status === 'active' && u.availability === 'online');
    }

    const active = await this.userRepo.list({
      status: 'active',
      availability: 'online',
      page: 1,
      limit: 1,
    });
    return active.total > 0;
  }

  private async markUserOfflineIfDisconnected(userId: string, now = new Date()): Promise<void> {
    if (this.isUserConnected(userId)) {
      return;
    }
    this.lastHeartbeatByUser.delete(userId);
    const user = await this.userRepo.findById(userId);
    if (!user || user.availability === 'offline') {
      return;
    }
    const previous = user.availability;
    await this.userRepo.updateAvailability(userId, 'offline', now);
    this.emitPresenceChanged(userId, previous, 'offline', now);
  }

  private emitPresenceChanged(
    userId: string,
    previousAvailability: UserAvailability,
    availability: UserAvailability,
    changedAt: Date,
  ): void {
    const event: UserPresenceChangedEvent = {
      userId,
      previousAvailability,
      availability,
      changedAt,
    };
    this.events.emit(DOMAIN_EVENTS.USER_PRESENCE_CHANGED, event);
  }
}
