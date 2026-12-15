import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import {
  objectIdSchema,
  submitEmailCsatRequestSchema,
  submitWidgetCsatRequestSchema,
  type CsatRequestResponse,
  type CsatResponseDto,
  type SubmitEmailCsatRequest,
  type SubmitWidgetCsatRequest,
} from '@kconnect/shared';
import { CurrentUser, Public } from '../../../common/auth/auth.decorator';
import type { AuthenticatedUser } from '../../../common/auth/auth-user.types';
import { RequiresFeature } from '../../../common/billing/billing.decorator';
import { AppError } from '../../../common/errors/app-error.util';
import { ThrottleProfile } from '../../../common/http/throttle-profile.decorator';
import { ZodValidationPipe } from '../../../common/http/zod-validation.pipe';
import { WidgetSessionGuard, type WidgetAuthenticatedRequest } from '../../widget';
import { CsatService, presentCsatResponse } from '../application/csat.service';

@Controller()
export class CsatController {
  constructor(private readonly csatService: CsatService) {}

  @Public()
  @UseGuards(WidgetSessionGuard)
  @ThrottleProfile('login')
  @Post('widget/csat')
  @HttpCode(HttpStatus.CREATED)
  async submitWidgetCsat(
    @Req() req: WidgetAuthenticatedRequest,
    @Body(new ZodValidationPipe(submitWidgetCsatRequestSchema)) body: SubmitWidgetCsatRequest,
  ): Promise<CsatResponseDto> {
    if (!req.widgetSession) {
      throw new AppError('unauthenticated', 'Widget session required');
    }
    const created = await this.csatService.submitFromWidget(req.widgetSession.contactId, body);
    return presentCsatResponse(created);
  }

  @Public()
  @ThrottleProfile('login')
  @Post('csat/submit')
  @HttpCode(HttpStatus.CREATED)
  async submitEmailCsat(
    @Body(new ZodValidationPipe(submitEmailCsatRequestSchema)) body: SubmitEmailCsatRequest,
  ): Promise<CsatResponseDto> {
    const created = await this.csatService.submitFromEmailToken(body);
    return presentCsatResponse(created);
  }

  @Post('tickets/:id/csat-request')
  @RequiresFeature('csat')
  @HttpCode(HttpStatus.OK)
  async requestCsat(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id', new ZodValidationPipe(objectIdSchema)) id: string,
  ): Promise<CsatRequestResponse> {
    return this.csatService.requestCsatForTicket(actor, id);
  }

  @Get('tickets/:id/csat')
  async getTicketCsat(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id', new ZodValidationPipe(objectIdSchema)) id: string,
  ): Promise<CsatResponseDto | null> {
    const found = await this.csatService.getForTicket(actor, id);
    return found ? presentCsatResponse(found) : null;
  }
}
