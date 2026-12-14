export { ContactsModule } from './contacts.module';
export {
  ContactsService,
  type IdentifyContactInput,
  type IdentifyContactResult,
  type ResolveVisitorSessionInput,
} from './application/contacts.service';
export { CONTACT_REPOSITORY, type ContactRepository } from './domain/contact.repository';
export {
  CONTACT_TICKETS_LOOKUP,
  type ContactTicketsCursorPage,
  type ContactTicketsLookupPort,
} from './domain/contact-tickets.port';
export {
  EMPTY_CONTACT_CONTEXT,
  normalizeContactEmail,
  verifyContactIdentityHmac,
  type ContactContextEntity,
  type ContactEntity,
  type CreateContactRecordInput,
  type ListContactsFilter,
  type PaginatedContactsResult,
  type UpdateContactRecordInput,
} from './domain/contact.entity';
export { presentContact, presentContactDetail } from './presentation/contacts.presenter';
