import type { TicketActivityActorType, TicketActivityType } from '@kconnect/shared';

export interface TicketActivityEntity {
  id: string;
  ticketId: string;
  type: TicketActivityType;
  actorType: TicketActivityActorType;
  actorId: string | null;
  payload: Record<string, unknown>;
  createdAt: Date;
}

export interface CreateTicketActivityInput {
  ticketId: string;
  type: TicketActivityType;
  actorType: TicketActivityActorType;
  actorId: string | null;
  payload: Record<string, unknown>;
}
