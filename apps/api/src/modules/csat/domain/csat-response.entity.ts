export interface CsatResponseEntity {
  id: string;
  ticketId: string;
  contactId: string;
  agentId: string | null;
  teamId: string | null;
  rating: number;
  comment: string | null;
  submittedAt: Date;
  createdAt: Date;
  updatedAt: Date;
}

export interface CreateCsatResponseInput {
  ticketId: string;
  contactId: string;
  agentId: string | null;
  teamId: string | null;
  rating: number;
  comment: string | null;
  submittedAt: Date;
}
