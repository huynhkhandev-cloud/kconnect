import { EventEmitter2 } from '@nestjs/event-emitter';
import type { UserAvailability } from '@kconnect/shared';
import {
  DOMAIN_EVENTS,
  type UserPresenceChangedEvent,
} from '../../../common/events/domain-events.constants';
import type { TeamMembershipLookupPort } from '../../../common/auth/team-membership-lookup.port';
import type { UserEntity, UserRepository } from '../../users';
import { DEFAULT_DISCONNECT_GRACE_MS, PresenceService } from './presence.service';

describe('FR-USR-003 & T1.5.4 PresenceService multi-tab tracking, grace timer & reaper (unit)', () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  function createHarness(initialAvailability: UserAvailability = 'offline') {
    const userState: UserEntity = {
      id: '6571a0ee0000000000000001',
      email: 'agent@presence.test',
      passwordHash: null,
      fullName: 'Agent Presence',
      avatarUrl: null,
      role: 'agent',
      status: 'active',
      availability: initialAvailability,
      availabilityChangedAt: new Date(),
      maxConcurrentTickets: 5,
      openTicketCount: 0,
      lastAssignedAt: null,
      skills: [],
      languages: [],
      locale: 'en',
      timeZone: 'Asia/Ho_Chi_Minh',
      twoFactor: { isEnabled: false, secretEncrypted: null, recoveryCodeHashes: [] },
      failedLoginCount: 0,
      lockedUntil: null,
      lastLoginAt: null,
      lastSeenAt: null,
      platformRole: null,
      defaultWorkspaceId: null,
      emailVerifiedAt: null,
      deletedAt: null,
      createdAt: new Date(),
      updatedAt: new Date(),
      version: 0,
    };

    const userRepo = {
      findById: jest.fn((id: string) =>
        Promise.resolve(id === userState.id ? { ...userState } : null),
      ),
      updateAvailability: jest.fn((id: string, availability: UserAvailability, now: Date) => {
        if (id !== userState.id) return Promise.resolve(null);
        userState.availability = availability;
        userState.availabilityChangedAt = now;
        return Promise.resolve({ ...userState });
      }),
    } as unknown as UserRepository;

    const teamLookup: TeamMembershipLookupPort = {
      findMembershipsByUserId: () => Promise.resolve([]),
      findUserIdsByTeamId: () => Promise.resolve([userState.id]),
      assignUserToTeams: () => Promise.resolve(),
    };

    const events = new EventEmitter2();
    const emitted: UserPresenceChangedEvent[] = [];
    events.on(DOMAIN_EVENTS.USER_PRESENCE_CHANGED, (evt: UserPresenceChangedEvent) =>
      emitted.push(evt),
    );

    const service = new PresenceService(userRepo, teamLookup, events);
    return { service, userState, emitted };
  }

  it('keeps user online across multiple tabs and sets offline 60 s after the LAST tab disconnects', async () => {
    const { service, userState, emitted } = createHarness('offline');

    // Tab 1 connects -> offline -> online
    await service.onAgentConnect(userState.id, 'sock-tab-1');
    expect(userState.availability).toBe('online');
    expect(service.isUserConnected(userState.id)).toBe(true);
    expect(emitted).toHaveLength(1);

    // Tab 2 connects -> stays online
    await service.onAgentConnect(userState.id, 'sock-tab-2');
    expect(emitted).toHaveLength(1);

    // Tab 1 disconnects -> Tab 2 is still open, so no offline transition even after 60 s
    service.onAgentDisconnect(userState.id, 'sock-tab-1');
    await jest.advanceTimersByTimeAsync(DEFAULT_DISCONNECT_GRACE_MS + 1000);
    expect(userState.availability).toBe('online');
    expect(service.isUserConnected(userState.id)).toBe(true);

    // Tab 2 disconnects -> still online during grace window, then offline after 60 s
    service.onAgentDisconnect(userState.id, 'sock-tab-2');
    await jest.advanceTimersByTimeAsync(DEFAULT_DISCONNECT_GRACE_MS - 5000);
    expect(userState.availability).toBe('online');

    await jest.advanceTimersByTimeAsync(6000);
    expect(userState.availability).toBe('offline');
    expect(emitted).toHaveLength(2);
    expect(emitted[1]?.availability).toBe('offline');
  });

  it('cancels grace timer on quick reconnect and reaps stale heartbeats', async () => {
    const { service, userState } = createHarness('offline');
    const t0 = new Date('2026-12-14T10:00:00.000Z');
    await service.onAgentConnect(userState.id, 'sock-1', t0);
    service.onAgentDisconnect(userState.id, 'sock-1');

    // Reconnect within grace period -> stays online
    await jest.advanceTimersByTimeAsync(20_000);
    await service.onAgentConnect(userState.id, 'sock-2', new Date(t0.getTime() + 20_000));
    await jest.advanceTimersByTimeAsync(DEFAULT_DISCONNECT_GRACE_MS);
    expect(userState.availability).toBe('online');

    // Heartbeat updates freshness; stale reaper marks offline when heartbeat stops > 90s
    service.onHeartbeat(userState.id, t0.getTime() + 50_000);
    expect(await service.reapStaleConnections(90_000, t0.getTime() + 100_000)).toEqual([]);
    expect(userState.availability).toBe('online');

    expect(await service.reapStaleConnections(90_000, t0.getTime() + 160_000)).toEqual([
      userState.id,
    ]);
    expect(userState.availability).toBe('offline');
  });
});
