import type {
  ContactEntity,
  CreateContactRecordInput,
  ListContactsFilter,
  PaginatedContactsResult,
  UpdateContactRecordInput,
} from './contact.entity';

export const CONTACT_REPOSITORY = Symbol('CONTACT_REPOSITORY');

export interface ContactRepository {
  create(input: CreateContactRecordInput): Promise<ContactEntity>;
  findById(id: string): Promise<ContactEntity | null>;
  findByIds(ids: string[]): Promise<ContactEntity[]>;
  findByVisitorId(visitorId: string): Promise<ContactEntity | null>;
  findByExternalId(externalId: string): Promise<ContactEntity | null>;
  findByEmail(email: string, options?: { verifiedOnly?: boolean }): Promise<ContactEntity | null>;
  list(filter: ListContactsFilter): Promise<PaginatedContactsResult>;
  findIdsByQuery(q: string, limit?: number): Promise<string[]>;
  update(id: string, patch: UpdateContactRecordInput): Promise<ContactEntity | null>;
  addVisitorIds(id: string, visitorIds: string[]): Promise<ContactEntity | null>;
  markMergedInto(sourceContactId: string, targetContactId: string): Promise<boolean>;
  incrementTicketCount(id: string, delta: number, lastAgentId?: string | null): Promise<void>;
  softDelete(id: string, deletedAt: Date): Promise<boolean>;
}
