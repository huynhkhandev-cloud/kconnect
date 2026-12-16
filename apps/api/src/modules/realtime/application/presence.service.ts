import { TenantContext } from '../../../common/tenancy/tenant-context.util';
import {
  TENANT_LOOKUP_PORT,
  type TenantLookupPort,
} from '../../../common/tenancy/tenant-lookup.port';
import { userRoom } from '../domain/rooms.util';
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
  private readonly lastHeartbeatByUser = new Map<
    string,
    { at: number; userId: string; workspaceId?: string }
  >();
  private readonly graceTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private disconnectGraceMs = DEFAULT_DISCONNECT_GRACE_MS;

  constructor(
    @Inject(USER_REPOSITORY)
    private readonly userRepo: UserRepository,
    @Inject(TEAM_MEMBERSHIP_LOOKUP)
    private readonly teamLookup: TeamMembershipLookupPort,
    private readonly events: EventEmitter2,
    @Inject(TENANT_LOOKUP_PORT) private readonly workspaces?: TenantLookupPort,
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
    const key = userRoom(userId);
    const existingTimer = this.graceTimers.get(key);
    if (existingTimer) {
      clearTimeout(existingTimer);
      this.graceTimers.delete(key);
    }

    let sockets = this.socketsByUser.get(key);
    if (!sockets) {
      sockets = new Set<string>();
      this.socketsByUser.set(key, sockets);
    }
    sockets.add(socketId);
    this.lastHeartbeatByUser.set(key, {
      at: now.getTime(),
      userId,
      workspaceId: TenantContext.get()?.workspaceId,
    });

    if (TenantContext.get()) {
      await this.setAvailability(userId, 'online', now, 'offline');
      return;
    }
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
    const key = userRoom(userId);
    const sockets = this.socketsByUser.get(key);
    if (!sockets) {
      return;
    }
    sockets.delete(socketId);
    if (sockets.size > 0) {
      return;
    }

    this.socketsByUser.delete(key);
    const existingTimer = this.graceTimers.get(key);
    if (existingTimer) {
      clearTimeout(existingTimer);
    }

    const timer = setTimeout(() => {
      this.graceTimers.delete(key);
      void this.markUserOfflineIfDisconnected(userId);
    }, this.disconnectGraceMs);
    timer.unref?.();
    this.graceTimers.set(key, timer);
  }

  onHeartbeat(userId: string, nowMs = Date.now()): void {
    const key = userRoom(userId);
    const heartbeat = this.lastHeartbeatByUser.get(key);
    if (heartbeat && this.socketsByUser.has(key)) heartbeat.at = nowMs;
  }

  async reapStaleConnections(
    staleAfterMs = DEFAULT_HEARTBEAT_STALE_MS,
    nowMs = Date.now(),
  ): Promise<string[]> {
    const reaped: string[] = [];
    for (const [key, { at: lastBeat, userId, workspaceId }] of this.lastHeartbeatByUser.entries()) {
      if (nowMs - lastBeat > staleAfterMs) {
        this.socketsByUser.delete(key);
        this.lastHeartbeatByUser.delete(key);
        const timer = this.graceTimers.get(key);
        if (timer) {
          clearTimeout(timer);
          this.graceTimers.delete(key);
        }
        const mark = () => this.markUserOfflineIfDisconnected(userId, new Date(nowMs));
        if (workspaceId) await TenantContext.run({ workspaceId, source: 'socket' }, mark);
        else await mark();
        reaped.push(userId);
      }
    }
    return reaped;
  }

  isUserConnected(userId: string): boolean {
    const key = userRoom(userId);
    const sockets = this.socketsByUser.get(key);
    return Boolean(sockets && sockets.size > 0);
  }

  getConnectedUserIds(): string[] {
    const prefix = userRoom('');
    return Array.from(this.socketsByUser.keys())
      .filter((key) => key.startsWith(prefix))
      .map((key) => key.slice(prefix.length));
  }

  async setAvailability(
    userId: string,
    availability: UserAvailability,
    now = new Date(),
    expected?: UserAvailability,
  ) {
    const workspaceId = TenantContext.requireWorkspaceId();
    const previous = await this.workspaces?.setMemberAvailability(
      workspaceId,
      userId,
      availability,
      expected,
    );
    if (previous) this.emitPresenceChanged(userId, previous, availability, now);
  }

  async hasOnlineAgentForTeam(teamId: string | null): Promise<boolean> {
    const workspaceId = TenantContext.get()?.workspaceId;
    if (workspaceId && this.workspaces) {
      const team = teamId ? await this.teamLookup.findUserIdsByTeamId(teamId) : undefined;
      return this.workspaces.hasOnlineMember(workspaceId, team);
    }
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
    this.lastHeartbeatByUser.delete(userRoom(userId));
    if (TenantContext.get()) {
      await this.setAvailability(userId, 'offline', now);
      return;
    }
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
