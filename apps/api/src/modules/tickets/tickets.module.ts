import { Inject, Module, OnModuleInit } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import {
  ATTACHMENT_LINKER,
  type AttachmentLinkerPort,
  type AttachmentOwnershipCheckInput,
} from '../../common/storage/attachment-linker.port';
import { AuditModule } from '../audit';
import { ChannelsModule } from '../channels';
import { CONTACT_TICKETS_LOOKUP, type ContactTicketsLookupPort } from '../contacts';
import { TEAM_OPEN_TICKETS_CHECKER, type TeamOpenTicketsChecker } from '../teams';
import { LiveBoardService } from './application/live-board.service';
import { MessagesService } from './application/messages.service';
import { SavedViewsService } from './application/saved-views.service';
import { TicketAssignmentService } from './application/ticket-assignment.service';
import { TicketOperationsService } from './application/ticket-operations.service';
import { TicketsService } from './application/tickets.service';
import { SAVED_VIEW_REPOSITORY } from './domain/saved-view.repository';
import { TICKET_REPOSITORY } from './domain/ticket.repository';
import { TICKET_MESSAGE_REPOSITORY } from './domain/ticket-message.repository';
import { SavedViewMongoRepository } from './infrastructure/saved-view.mongo-repository';
import { SavedView, SavedViewSchema } from './infrastructure/schemas/saved-view.schema';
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
import { TicketMessageMongoRepository } from './infrastructure/ticket-message.mongo-repository';
import { LiveBoardController } from './presentation/live-board.controller';
import { MessagesController } from './presentation/messages.controller';
import { SavedViewsController } from './presentation/saved-views.controller';
import { TicketsController } from './presentation/tickets.controller';

interface BindablePort<T> {
  bindImplementation?: (impl: T) => void;
}

class BindableAttachmentLinker implements AttachmentLinkerPort, BindablePort<AttachmentLinkerPort> {
  private delegate: AttachmentLinkerPort | null = null;

  bindImplementation(impl: AttachmentLinkerPort): void {
    this.delegate = impl;
  }

  async assertOwnedAndAttachable(input: AttachmentOwnershipCheckInput): Promise<void> {
    if (this.delegate) {
      await this.delegate.assertOwnedAndAttachable(input);
    }
  }

  async linkToMessage(attachmentIds: string[], ticketId: string, messageId: string): Promise<void> {
    if (this.delegate) {
      await this.delegate.linkToMessage(attachmentIds, ticketId, messageId);
    }
  }
}

@Module({
  imports: [
    AuditModule,
    ChannelsModule,
    MongooseModule.forFeature([
      { name: TicketDocument.name, schema: TicketSchema },
      { name: TicketActivityDocument.name, schema: TicketActivitySchema },
      { name: TicketMessageDocument.name, schema: TicketMessageSchema },
      { name: SavedView.name, schema: SavedViewSchema },
    ]),
  ],
  controllers: [LiveBoardController, TicketsController, MessagesController, SavedViewsController],
  providers: [
    LiveBoardService,
    TicketMongoRepository,
    {
      provide: TICKET_REPOSITORY,
      useExisting: TicketMongoRepository,
    },
    TicketMessageMongoRepository,
    {
      provide: TICKET_MESSAGE_REPOSITORY,
      useExisting: TicketMessageMongoRepository,
    },
    SavedViewMongoRepository,
    {
      provide: SAVED_VIEW_REPOSITORY,
      useExisting: SavedViewMongoRepository,
    },
    TicketsService,
    MessagesService,
    TicketAssignmentService,
    TicketOperationsService,
    SavedViewsService,
    {
      provide: ATTACHMENT_LINKER,
      useClass: BindableAttachmentLinker,
    },
  ],
  exports: [
    TICKET_REPOSITORY,
    TICKET_MESSAGE_REPOSITORY,
    ATTACHMENT_LINKER,
    TicketsService,
    MessagesService,
    TicketAssignmentService,
  ],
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
