import type { ContactRecentTicketSummary } from '@kconnect/shared';
import type { AuthenticatedUser } from '../../../common/auth/auth-user.types';

export const CONTACT_TICKETS_LOOKUP = Symbol('CONTACT_TICKETS_LOOKUP');

export interface ContactTicketsCursorPage {
  items: ContactRecentTicketSummary[];
  nextCursor: string | null;
  hasMore: boolean;
}

export interface ContactTicketsLookupPort {
  findRecentTicketsForContact(
    contactId: string,
    actor: AuthenticatedUser,
    limit: number,
  ): Promise<ContactRecentTicketSummary[]>;
  listTicketsForContact(
    contactId: string,
    actor: AuthenticatedUser,
    cursor: string | undefined,
    limit: number,
  ): Promise<ContactTicketsCursorPage>;
  reassignTicketsForMergedContact?(
    sourceContactId: string,
    targetContactId: string,
  ): Promise<number>;
}
