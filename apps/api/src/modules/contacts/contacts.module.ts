import { Global, Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { ContactsService } from './application/contacts.service';
import { CONTACT_REPOSITORY } from './domain/contact.repository';
import {
  CONTACT_TICKETS_LOOKUP,
  type ContactTicketsLookupPort,
} from './domain/contact-tickets.port';
import { ContactMongoRepository } from './infrastructure/contact.mongo-repository';
import { ContactDocument, ContactSchema } from './infrastructure/schemas/contact.schema';
import { ContactsController } from './presentation/contacts.controller';

function createBindableContactTicketsLookup(): ContactTicketsLookupPort & {
  bindImplementation: (impl: ContactTicketsLookupPort) => void;
} {
  let delegate: ContactTicketsLookupPort = {
    findRecentTicketsForContact: () => Promise.resolve([]),
    listTicketsForContact: () => Promise.resolve({ items: [], nextCursor: null, hasMore: false }),
  };
  return {
    bindImplementation(impl: ContactTicketsLookupPort): void {
      delegate = impl;
    },
    findRecentTicketsForContact: (contactId, actor, limit) =>
      delegate.findRecentTicketsForContact(contactId, actor, limit),
    listTicketsForContact: (contactId, actor, cursor, limit) =>
      delegate.listTicketsForContact(contactId, actor, cursor, limit),
    reassignTicketsForMergedContact: (sourceContactId, targetContactId) =>
      delegate.reassignTicketsForMergedContact
        ? delegate.reassignTicketsForMergedContact(sourceContactId, targetContactId)
        : Promise.resolve(0),
  };
}

@Global()
@Module({
  imports: [MongooseModule.forFeature([{ name: ContactDocument.name, schema: ContactSchema }])],
  controllers: [ContactsController],
  providers: [
    ContactMongoRepository,
    {
      provide: CONTACT_REPOSITORY,
      useExisting: ContactMongoRepository,
    },
    {
      provide: CONTACT_TICKETS_LOOKUP,
      useFactory: createBindableContactTicketsLookup,
    },
    ContactsService,
  ],
  exports: [CONTACT_REPOSITORY, CONTACT_TICKETS_LOOKUP, ContactsService],
})
export class ContactsModule {}
