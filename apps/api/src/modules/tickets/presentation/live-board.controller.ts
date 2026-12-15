import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import {
  liveAssignmentSchema,
  liveBoardQuerySchema,
  objectIdSchema,
  type LiveBoardQuery,
  type LiveAssignment,
} from '@kconnect/shared';
import type { Request } from 'express';
import { CurrentUser, Roles } from '../../../common/auth/auth.decorator';
import type { AuthenticatedUser } from '../../../common/auth/auth-user.types';
import { extractHttpAuditContext } from '../../../common/http/request-audit.util';
import { ZodValidationPipe } from '../../../common/http/zod-validation.pipe';
import { LiveBoardService } from '../application/live-board.service';
import { TicketAssignmentService } from '../application/ticket-assignment.service';
import { presentTicket } from './tickets.presenter';

@Roles('manager', 'admin')
@Controller('live')
export class LiveBoardController {
  constructor(
    private readonly board: LiveBoardService,
    private readonly assignments: TicketAssignmentService,
  ) {}

  @Get('board')
  getBoard(@Query(new ZodValidationPipe(liveBoardQuerySchema)) query: LiveBoardQuery) {
    return this.board.getBoard(query);
  }

  @Post('tickets/:id/assign')
  @HttpCode(HttpStatus.OK)
  async assign(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id', new ZodValidationPipe(objectIdSchema)) id: string,
    @Body(new ZodValidationPipe(liveAssignmentSchema)) body: LiveAssignment,
    @Req() request: Request,
  ) {
    const { ticket, contact } = await this.assignments.assignTicket(
      actor,
      id,
      body,
      undefined,
      extractHttpAuditContext(request),
    );
    return presentTicket(ticket, contact);
  }
}
