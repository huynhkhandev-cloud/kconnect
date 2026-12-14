import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import {
  changeTicketStatusRequestSchema,
  createTicketRequestSchema,
  listTicketsQuerySchema,
  objectIdSchema,
  updateTicketRequestSchema,
  type ChangeTicketStatusRequest,
  type CreateTicketRequest,
  type ListTicketsQuery,
  type TicketActivityResponse,
  type TicketCountsResponse,
  type TicketResponse,
  type UpdateTicketRequest,
} from '@kconnect/shared';
import { CurrentUser } from '../../../common/auth/auth.decorator';
import type { AuthenticatedUser } from '../../../common/auth/auth-user.types';
import { withCursorMeta, type PaginatedResult } from '../../../common/http/envelope.decorator';
import { ZodValidationPipe } from '../../../common/http/zod-validation.pipe';
import { TicketsService } from '../application/tickets.service';
import { presentTicket, presentTicketActivity } from './tickets.presenter';

@Controller('tickets')
export class TicketsController {
  constructor(private readonly ticketsService: TicketsService) {}

  @Get()
  async listTickets(
    @CurrentUser() actor: AuthenticatedUser,
    @Query(new ZodValidationPipe(listTicketsQuerySchema)) query: ListTicketsQuery,
  ): Promise<
    PaginatedResult<
      TicketResponse,
      { limit: number; next_cursor: string | null; has_more: boolean }
    >
  > {
    const page = await this.ticketsService.listTickets(actor, query);
    return withCursorMeta(
      page.items.map(({ ticket, contact }) => presentTicket(ticket, contact)),
      {
        limit: query.limit,
        next_cursor: page.nextCursor,
        has_more: page.hasMore,
      },
    );
  }

  @Get('counts')
  async getCounts(@CurrentUser() actor: AuthenticatedUser): Promise<TicketCountsResponse> {
    return this.ticketsService.getCounts(actor);
  }

  @Post()
  @HttpCode(HttpStatus.CREATED)
  async createTicket(
    @CurrentUser() actor: AuthenticatedUser,
    @Body(new ZodValidationPipe(createTicketRequestSchema)) body: CreateTicketRequest,
  ): Promise<TicketResponse> {
    const { ticket, contact } = await this.ticketsService.createTicketAsAgent(actor, body);
    return presentTicket(ticket, contact);
  }

  @Get(':id')
  async getTicket(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id', new ZodValidationPipe(objectIdSchema)) id: string,
  ): Promise<TicketResponse> {
    const { ticket, contact } = await this.ticketsService.getTicketById(actor, id);
    return presentTicket(ticket, contact);
  }

  @Patch(':id')
  async updateTicket(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id', new ZodValidationPipe(objectIdSchema)) id: string,
    @Body(new ZodValidationPipe(updateTicketRequestSchema)) body: UpdateTicketRequest,
  ): Promise<TicketResponse> {
    const { ticket, contact } = await this.ticketsService.updateTicket(actor, id, body);
    return presentTicket(ticket, contact);
  }

  @Post(':id/status')
  @HttpCode(HttpStatus.OK)
  async changeStatus(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id', new ZodValidationPipe(objectIdSchema)) id: string,
    @Body(new ZodValidationPipe(changeTicketStatusRequestSchema)) body: ChangeTicketStatusRequest,
  ): Promise<TicketResponse> {
    const { ticket, contact } = await this.ticketsService.changeStatus(actor, id, body);
    return presentTicket(ticket, contact);
  }

  @Get(':id/activities')
  async listActivities(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id', new ZodValidationPipe(objectIdSchema)) id: string,
  ): Promise<TicketActivityResponse[]> {
    const activities = await this.ticketsService.listActivities(actor, id);
    return activities.map(presentTicketActivity);
  }
}
