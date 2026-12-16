import { ResolvedTenantInterceptor } from '../../../common/tenancy/resolved-tenant.interceptor';
import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Options,
  Patch,
  Post,
  Query,
  Req,
  Res,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import {
  createWidgetSessionRequestSchema,
  markTicketReadRequestSchema,
  patchWidgetContactRequestSchema,
  widgetListMessagesQuerySchema,
  widgetOfflineMessageRequestSchema,
  widgetProactiveValidateRequestSchema,
  widgetSendMessageRequestSchema,
  type AttachmentResponse,
  type CreateWidgetSessionRequest,
  type MarkTicketReadRequest,
  type PatchWidgetContactRequest,
  type WidgetListMessagesQuery,
  type WidgetMessageResponse,
  type WidgetOfflineMessageRequest,
  type WidgetProactiveValidateRequest,
  type WidgetProactiveValidateResponse,
  type WidgetSendMessageRequest,
  type WidgetSessionResponse,
} from '@kconnect/shared';
import type { Request, Response } from 'express';
import multer from 'multer';
import { Public } from '../../../common/auth/auth.decorator';
import { AppError } from '../../../common/errors/app-error.util';
import {
  SkipEnvelope,
  withCursorMeta,
  type PaginatedResult,
} from '../../../common/http/envelope.decorator';
import { ZodValidationPipe } from '../../../common/http/zod-validation.pipe';
import { presentAttachment } from '../../files';
import { WidgetService } from '../application/widget.service';
import {
  WidgetSessionGuard,
  applyWidgetCorsHeaders,
  type WidgetAuthenticatedRequest,
} from './widget-session.guard';

interface MulterMemoryFile {
  originalname: string;
  size: number;
  buffer: Buffer;
}

const MULTER_HARD_CAP_BYTES = 20 * 1024 * 1024;

@Public()
@Controller('widget')
@UseInterceptors(ResolvedTenantInterceptor)
export class WidgetController {
  constructor(private readonly widgetService: WidgetService) {}

  @SkipEnvelope()
  @Options('*')
  @HttpCode(HttpStatus.NO_CONTENT)
  handlePreflight(@Req() req: Request, @Res() res: Response): void {
    const origin = typeof req.headers.origin === 'string' ? req.headers.origin : null;
    applyWidgetCorsHeaders(res, origin);
    res.status(HttpStatus.NO_CONTENT).send();
  }

  @Post('sessions')
  @HttpCode(HttpStatus.OK)
  async createSession(
    @Body(new ZodValidationPipe(createWidgetSessionRequestSchema))
    body: CreateWidgetSessionRequest,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<WidgetSessionResponse> {
    const origin = typeof req.headers.origin === 'string' ? req.headers.origin : null;
    const headerCountry =
      typeof req.headers['cf-ipcountry'] === 'string'
        ? req.headers['cf-ipcountry']
        : typeof req.headers['x-country-code'] === 'string'
          ? req.headers['x-country-code']
          : null;

    const { response } = await this.widgetService.createSession(body, {
      onAllowedOrigin: (allowedOrigin) => applyWidgetCorsHeaders(res, allowedOrigin),
      origin,
      rawIp: req.ip ?? null,
      userAgent: typeof req.headers['user-agent'] === 'string' ? req.headers['user-agent'] : null,
      headerCountry,
    });

    return response;
  }

  @UseGuards(WidgetSessionGuard)
  @Patch('contact')
  async patchContact(
    @Req() req: WidgetAuthenticatedRequest,
    @Body(new ZodValidationPipe(patchWidgetContactRequestSchema))
    body: PatchWidgetContactRequest,
  ): Promise<{ id: string; name: string | null; email: string | null; phone: string | null }> {
    return this.widgetService.updateContact(this.requireSession(req), body);
  }

  @UseGuards(WidgetSessionGuard)
  @Get('tickets/current')
  async getCurrentTicket(
    @Req() req: WidgetAuthenticatedRequest,
    @Query(new ZodValidationPipe(widgetListMessagesQuerySchema))
    query: WidgetListMessagesQuery,
  ) {
    return this.widgetService.getCurrentTicket(this.requireSession(req), query);
  }

  @UseGuards(WidgetSessionGuard)
  @Get('tickets/current/messages')
  async listCurrentMessages(
    @Req() req: WidgetAuthenticatedRequest,
    @Query(new ZodValidationPipe(widgetListMessagesQuerySchema))
    query: WidgetListMessagesQuery,
  ): Promise<
    PaginatedResult<
      WidgetMessageResponse,
      { limit: number; next_cursor: string | null; has_more: boolean }
    >
  > {
    const page = await this.widgetService.listCurrentMessages(this.requireSession(req), query);
    return withCursorMeta(page.items, {
      limit: query.limit,
      next_cursor: page.nextCursor,
      has_more: page.hasMore,
    });
  }

  @UseGuards(WidgetSessionGuard)
  @Post('tickets/current/messages')
  async sendMessage(
    @Req() req: WidgetAuthenticatedRequest,
    @Body(new ZodValidationPipe(widgetSendMessageRequestSchema))
    body: WidgetSendMessageRequest,
    @Res({ passthrough: true }) res: Response,
  ): Promise<{
    message: WidgetMessageResponse;
    ticket: { id: string; code: string; status: string };
  }> {
    const result = await this.widgetService.sendMessage(this.requireSession(req), body);
    res.status(result.isDuplicate ? HttpStatus.OK : HttpStatus.CREATED);
    return { message: result.message, ticket: result.ticket };
  }

  @UseGuards(WidgetSessionGuard)
  @Post('tickets/current/read')
  @HttpCode(HttpStatus.OK)
  async markRead(
    @Req() req: WidgetAuthenticatedRequest,
    @Body(new ZodValidationPipe(markTicketReadRequestSchema))
    body: MarkTicketReadRequest,
  ): Promise<{ marked_count: number; unread_count: number }> {
    return this.widgetService.markRead(this.requireSession(req), body.up_to_message_id);
  }

  @UseGuards(WidgetSessionGuard)
  @Post('offline-messages')
  @HttpCode(HttpStatus.CREATED)
  async submitOfflineMessage(
    @Req() req: WidgetAuthenticatedRequest,
    @Body(new ZodValidationPipe(widgetOfflineMessageRequestSchema))
    body: WidgetOfflineMessageRequest,
  ): Promise<{ accepted: true; ticket: { id: string; code: string; status: string } | null }> {
    return this.widgetService.submitOfflineMessage(this.requireSession(req), body);
  }

  @UseGuards(WidgetSessionGuard)
  @Post('files')
  @HttpCode(HttpStatus.CREATED)
  @UseInterceptors(
    FileInterceptor('file', {
      storage: multer.memoryStorage(),
      limits: {
        fileSize: MULTER_HARD_CAP_BYTES,
        files: 1,
      },
    }),
  )
  async uploadFile(
    @Req() req: WidgetAuthenticatedRequest,
    @UploadedFile() file: MulterMemoryFile | undefined,
  ): Promise<AttachmentResponse> {
    if (!file) {
      throw new AppError('validation_failed', 'Multipart field "file" is required');
    }
    const created = await this.widgetService.uploadFile(this.requireSession(req), file);
    return presentAttachment(created);
  }

  @UseGuards(WidgetSessionGuard)
  @Post('proactive/validate')
  @HttpCode(HttpStatus.OK)
  async validateProactiveTrigger(
    @Req() req: WidgetAuthenticatedRequest,
    @Body(new ZodValidationPipe(widgetProactiveValidateRequestSchema))
    body: WidgetProactiveValidateRequest,
  ): Promise<WidgetProactiveValidateResponse> {
    return this.widgetService.validateProactiveTrigger(this.requireSession(req), body);
  }

  private requireSession(req: WidgetAuthenticatedRequest) {
    if (!req.widgetSession) {
      throw new AppError('unauthenticated', 'Widget session not found');
    }
    return req.widgetSession;
  }
}
