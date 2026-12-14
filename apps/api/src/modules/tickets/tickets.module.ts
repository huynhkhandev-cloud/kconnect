import { Inject, Module, OnModuleInit } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { ChannelsModule } from '../channels';
import { CONTACT_TICKETS_LOOKUP, type ContactTicketsLookupPort } from '../contacts';
import { TEAM_OPEN_TICKETS_CHECKER, type TeamOpenTicketsChecker } from '../teams';
import { TicketsService } from './application/tickets.service';
import { TICKET_REPOSITORY } from './domain/ticket.repository';
import { TicketDocument, TicketSchema } from './infrastructure/schemas/ticket.schema';
import {
  TicketActivityDocument,
  TicketActivitySchema,
} from './infrastructure/schemas/ticket-activity.schema';
import {
  TicketMessageDocument,
  TicketMessageSchema,
} from './infrastructure/schemas/ticket-message.schema';
import { TicketMongoRepository } from './infrastructure/ticket.mongo-repository';
import { TicketsController } from './presentation/tickets.controller';

interface BindablePort<T> {
  bindImplementation?: (impl: T) => void;
}

@Module({
  imports: [
    ChannelsModule,
    MongooseModule.forFeature([
      { name: TicketDocument.name, schema: TicketSchema },
      { name: TicketActivityDocument.name, schema: TicketActivitySchema },
      { name: TicketMessageDocument.name, schema: TicketMessageSchema },
    ]),
  ],
  controllers: [TicketsController],
  providers: [
    TicketMongoRepository,
    {
      provide: TICKET_REPOSITORY,
      useExisting: TicketMongoRepository,
    },
    TicketsService,
  ],
  exports: [TICKET_REPOSITORY, TicketsService],
})
export class TicketsModule implements OnModuleInit {
  constructor(
    private readonly ticketRepo: TicketMongoRepository,
    @Inject(CONTACT_TICKETS_LOOKUP)
    private readonly contactTicketsLookup: ContactTicketsLookupPort &
      BindablePort<ContactTicketsLookupPort>,
    @Inject(TEAM_OPEN_TICKETS_CHECKER)
    private readonly teamOpenTicketsChecker: TeamOpenTicketsChecker &
      BindablePort<TeamOpenTicketsChecker>,
  ) {}

  onModuleInit(): void {
    this.contactTicketsLookup.bindImplementation?.(this.ticketRepo);
    this.teamOpenTicketsChecker.bindImplementation?.(this.ticketRepo);
  }
}
