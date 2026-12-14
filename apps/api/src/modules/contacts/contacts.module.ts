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

const NOOP_CONTACT_TICKETS_LOOKUP: ContactTicketsLookupPort = {
  findRecentTicketsForContact: () => Promise.resolve([]),
  listTicketsForContact: () => Promise.resolve({ items: [], nextCursor: null, hasMore: false }),
};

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
      useValue: NOOP_CONTACT_TICKETS_LOOKUP,
    },
    ContactsService,
  ],
  exports: [CONTACT_REPOSITORY, CONTACT_TICKETS_LOOKUP, ContactsService],
})
export class ContactsModule {}
