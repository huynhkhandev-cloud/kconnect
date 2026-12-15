import { Controller, Get, HttpCode, HttpStatus, Param, Post } from '@nestjs/common';
import { objectIdSchema, type TicketSuggestionResponse } from '@kconnect/shared';
import { CurrentUser } from '../../../common/auth/auth.decorator';
import type { AuthenticatedUser } from '../../../common/auth/auth-user.types';
import { ZodValidationPipe } from '../../../common/http/zod-validation.pipe';
import { AiClassificationService } from '../application/ai-classification.service';

@Controller('tickets/:id/suggestion')
export class AiClassificationController {
  constructor(private readonly service: AiClassificationService) {}

  @Get()
  getSuggestion(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id', new ZodValidationPipe(objectIdSchema)) ticketId: string,
  ): Promise<TicketSuggestionResponse | null> {
    return this.service.getSuggestionForTicket(actor, ticketId);
  }

  @Post('classify')
  @HttpCode(HttpStatus.OK)
  classifyNow(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id', new ZodValidationPipe(objectIdSchema)) ticketId: string,
  ): Promise<TicketSuggestionResponse> {
    return this.service.reclassifyForActor(actor, ticketId);
  }

  @Post('apply')
  @HttpCode(HttpStatus.OK)
  applySuggestion(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id', new ZodValidationPipe(objectIdSchema)) ticketId: string,
  ): Promise<TicketSuggestionResponse> {
    return this.service.applySuggestion(actor, ticketId);
  }

  @Post('dismiss')
  @HttpCode(HttpStatus.OK)
  dismissSuggestion(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id', new ZodValidationPipe(objectIdSchema)) ticketId: string,
  ): Promise<TicketSuggestionResponse> {
    return this.service.dismissSuggestion(actor, ticketId);
  }
}
