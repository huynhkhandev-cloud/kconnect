import type { CreateCsatResponseInput, CsatResponseEntity } from './csat-response.entity';

export const CSAT_RESPONSE_REPOSITORY = Symbol('CSAT_RESPONSE_REPOSITORY');

export interface CsatResponseRepository {
  create(input: CreateCsatResponseInput): Promise<CsatResponseEntity>;
  findByTicketId(ticketId: string): Promise<CsatResponseEntity | null>;
  listInRange(filter: {
    from: Date;
    to: Date;
    teamId?: string;
    agentId?: string;
  }): Promise<CsatResponseEntity[]>;
}
