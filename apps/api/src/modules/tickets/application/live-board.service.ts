import { Inject, Injectable } from '@nestjs/common';
import type { LiveBoard, LiveBoardQuery } from '@kconnect/shared';
import { USER_REPOSITORY, type UserRepository } from '../../users';
import { TICKET_REPOSITORY, type TicketRepository } from '../domain/ticket.repository';

@Injectable()
export class LiveBoardService {
  constructor(
    @Inject(TICKET_REPOSITORY) private readonly tickets: TicketRepository,
    @Inject(USER_REPOSITORY) private readonly users: UserRepository,
  ) {}

  async getBoard(query: LiveBoardQuery): Promise<LiveBoard> {
    const [{ tickets, totals, loads }, users] = await Promise.all([
      this.tickets.liveSnapshot(query),
      this.users.findAllActiveAgents(),
    ]);
    const agents = users
      .filter((user) => user.status === 'active')
      .map((user) => ({
        id: user.id,
        full_name: user.fullName,
        availability: user.availability,
        open_ticket_count: loads.get(user.id) ?? 0,
        max_concurrent_tickets: user.maxConcurrentTickets,
      }))
      .sort((a, b) => a.full_name.localeCompare(b.full_name));
    return { totals, tickets, agents };
  }
}
