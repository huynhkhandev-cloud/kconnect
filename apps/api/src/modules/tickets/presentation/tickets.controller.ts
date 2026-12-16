import { AllowSupport } from '../../../common/tenancy/support-access.port';
import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import {
  assignTicketRequestSchema,
  bulkTicketsRequestSchema,
  changeTicketStatusRequestSchema,
  createTicketRequestSchema,
  listTicketsQuerySchema,
  mergeTicketRequestSchema,
  objectIdSchema,
  transferTicketRequestSchema,
  updateTicketRequestSchema,
  type AssignTicketRequest,
  type BulkTicketsRequest,
  type BulkTicketsResponse,
  type ChangeTicketStatusRequest,
  type CreateTicketRequest,
  type ListTicketsQuery,
  type MergeTicketRequest,
  type TicketActivityResponse,
  type TicketCountsResponse,
  type TicketResponse,
  type TransferTicketRequest,
  type UpdateTicketRequest,
} from '@kconnect/shared';
import type { Request } from 'express';
import {
  AllowApiToken,
  CurrentUser,
  RequirePermissions,
} from '../../../common/auth/auth.decorator';
import type { AuthenticatedUser } from '../../../common/auth/auth-user.types';
import { withCursorMeta, type PaginatedResult } from '../../../common/http/envelope.decorator';
import { extractHttpAuditContext } from '../../../common/http/request-audit.util';
import { ConsumesQuota } from '../../../common/billing/billing.decorator';
import { ZodValidationPipe } from '../../../common/http/zod-validation.pipe';
import { TicketAssignmentService } from '../application/ticket-assignment.service';
import { TicketOperationsService } from '../application/ticket-operations.service';
import { TicketsService } from '../application/tickets.service';
import { presentTicket, presentTicketActivity } from './tickets.presenter';

@Controller('tickets')
export class TicketsController {
  constructor(
    private readonly ticketsService: TicketsService,
    private readonly assignmentService: TicketAssignmentService,
    private readonly operationsService: TicketOperationsService,
  ) {}

  @Get()
  @AllowSupport()
  @AllowApiToken('tickets:read')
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
      page.items.map(({ ticket, contact }) => presentTicket(ticket, contact, actor)),
      {
        limit: query.limit,
        next_cursor: page.nextCursor,
        has_more: page.hasMore,
      },
    );
  }

  @Get('counts')
  @AllowSupport()
  @AllowApiToken('tickets:read')
  async getCounts(@CurrentUser() actor: AuthenticatedUser): Promise<TicketCountsResponse> {
    return this.ticketsService.getCounts(actor);
  }

  @Post('bulk')
  @RequirePermissions('tickets:bulk')
  @HttpCode(HttpStatus.OK)
  async bulkAction(
    @CurrentUser() actor: AuthenticatedUser,
    @Body(new ZodValidationPipe(bulkTicketsRequestSchema)) body: BulkTicketsRequest,
    @Headers('idempotency-key') idempotencyKey?: string,
  ): Promise<BulkTicketsResponse> {
    return this.operationsService.executeBulkAction(actor, body, idempotencyKey);
  }

  @Post()
  @AllowApiToken('tickets:write')
  @ConsumesQuota('tickets')
  @HttpCode(HttpStatus.CREATED)
  async createTicket(
    @CurrentUser() actor: AuthenticatedUser,
    @Body(new ZodValidationPipe(createTicketRequestSchema)) body: CreateTicketRequest,
  ): Promise<TicketResponse> {
    const { ticket, contact } = await this.ticketsService.createTicketAsAgent(actor, body);
    return presentTicket(ticket, contact, actor);
  }

  @Get(':id')
  @AllowSupport()
  @AllowApiToken('tickets:read')
  async getTicket(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id', new ZodValidationPipe(objectIdSchema)) id: string,
  ): Promise<TicketResponse> {
    const { ticket, contact } = await this.ticketsService.getTicketById(actor, id);
    return presentTicket(ticket, contact, actor);
  }

  @Patch(':id')
  @AllowSupport()
  @AllowApiToken('tickets:write')
  async updateTicket(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id', new ZodValidationPipe(objectIdSchema)) id: string,
    @Body(new ZodValidationPipe(updateTicketRequestSchema)) body: UpdateTicketRequest,
  ): Promise<TicketResponse> {
    const { ticket, contact } = await this.ticketsService.updateTicket(actor, id, body);
    return presentTicket(ticket, contact, actor);
  }

  @Post(':id/status')
  @AllowApiToken('tickets:write')
  @HttpCode(HttpStatus.OK)
  async changeStatus(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id', new ZodValidationPipe(objectIdSchema)) id: string,
    @Body(new ZodValidationPipe(changeTicketStatusRequestSchema)) body: ChangeTicketStatusRequest,
  ): Promise<TicketResponse> {
    const { ticket, contact } = await this.ticketsService.changeStatus(actor, id, body);
    return presentTicket(ticket, contact, actor);
  }

  @Post(':id/claim')
  @AllowApiToken('tickets:write')
  @HttpCode(HttpStatus.OK)
  async claimTicket(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id', new ZodValidationPipe(objectIdSchema)) id: string,
  ): Promise<TicketResponse> {
    const { ticket, contact } = await this.assignmentService.claimTicket(actor, id);
    return presentTicket(ticket, contact, actor);
  }

  @Post(':id/assign')
  @AllowApiToken('tickets:write')
  @HttpCode(HttpStatus.OK)
  async assignTicket(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id', new ZodValidationPipe(objectIdSchema)) id: string,
    @Body(new ZodValidationPipe(assignTicketRequestSchema)) body: AssignTicketRequest,
  ): Promise<TicketResponse> {
    const { ticket, contact } = await this.assignmentService.assignTicket(actor, id, body);
    return presentTicket(ticket, contact, actor);
  }

  @Post(':id/transfer')
  @AllowApiToken('tickets:write')
  @HttpCode(HttpStatus.OK)
  async transferTicket(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id', new ZodValidationPipe(objectIdSchema)) id: string,
    @Body(new ZodValidationPipe(transferTicketRequestSchema)) body: TransferTicketRequest,
  ): Promise<TicketResponse> {
    const { ticket, contact } = await this.assignmentService.transferTicket(actor, id, body);
    return presentTicket(ticket, contact, actor);
  }

  @Post(':id/merge')
  @RequirePermissions('tickets:merge')
  @HttpCode(HttpStatus.OK)
  async mergeTicket(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id', new ZodValidationPipe(objectIdSchema)) id: string,
    @Body(new ZodValidationPipe(mergeTicketRequestSchema)) body: MergeTicketRequest,
    @Req() req: Request,
  ): Promise<TicketResponse> {
    const { ticket, contact } = await this.operationsService.mergeTickets(
      actor,
      id,
      body.target_ticket_id,
      extractHttpAuditContext(req),
    );
    return presentTicket(ticket, contact, actor);
  }

  @Get(':id/activities')
  @AllowApiToken('tickets:read')
  async listActivities(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id', new ZodValidationPipe(objectIdSchema)) id: string,
  ): Promise<TicketActivityResponse[]> {
    const activities = await this.ticketsService.listActivities(actor, id);
    return activities.map(presentTicketActivity);
  }
}
