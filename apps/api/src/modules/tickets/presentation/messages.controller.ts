import { AllowSupport } from '../../../common/tenancy/support-access.port';
import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Query,
  Res,
} from '@nestjs/common';
import {
  listMessagesQuerySchema,
  markTicketReadRequestSchema,
  objectIdSchema,
  sendMessageRequestSchema,
  type ListMessagesQuery,
  type MarkTicketReadRequest,
  type MarkTicketReadResponse,
  type SendMessageRequest,
  type TicketMessageResponse,
} from '@kconnect/shared';
import type { Response } from 'express';
import { AllowApiToken, CurrentUser } from '../../../common/auth/auth.decorator';
import type { AuthenticatedUser } from '../../../common/auth/auth-user.types';
import { withCursorMeta, type PaginatedResult } from '../../../common/http/envelope.decorator';
import { ZodValidationPipe } from '../../../common/http/zod-validation.pipe';
import { MessagesService } from '../application/messages.service';
import { presentTicketMessage } from './messages.presenter';

@Controller('tickets/:id')
export class MessagesController {
  constructor(private readonly messagesService: MessagesService) {}

  @Get('messages')
  @AllowSupport()
  @AllowApiToken('tickets:read')
  async listMessages(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id', new ZodValidationPipe(objectIdSchema)) id: string,
    @Query(new ZodValidationPipe(listMessagesQuerySchema)) query: ListMessagesQuery,
  ): Promise<
    PaginatedResult<
      TicketMessageResponse,
      { limit: number; next_cursor: string | null; has_more: boolean }
    >
  > {
    const page = await this.messagesService.listMessagesForAgent(actor, id, query);
    return withCursorMeta(page.items.map(presentTicketMessage), {
      limit: query.limit,
      next_cursor: page.nextCursor,
      has_more: page.hasMore,
    });
  }

  @Post('messages')
  @AllowSupport()
  @AllowApiToken('tickets:write')
  async sendMessage(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id', new ZodValidationPipe(objectIdSchema)) id: string,
    @Body(new ZodValidationPipe(sendMessageRequestSchema)) body: SendMessageRequest,
    @Res({ passthrough: true }) res: Response,
  ): Promise<TicketMessageResponse> {
    const result = await this.messagesService.sendMessageAsAgent(actor, id, body);
    res.status(result.isDuplicate ? HttpStatus.OK : HttpStatus.CREATED);
    return presentTicketMessage(result.message);
  }

  @Post('read')
  @AllowApiToken('tickets:write')
  @HttpCode(HttpStatus.OK)
  async markRead(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id', new ZodValidationPipe(objectIdSchema)) id: string,
    @Body(new ZodValidationPipe(markTicketReadRequestSchema)) body: MarkTicketReadRequest,
  ): Promise<MarkTicketReadResponse> {
    return this.messagesService.markReadByAgent(actor, id, body.up_to_message_id);
  }
}
