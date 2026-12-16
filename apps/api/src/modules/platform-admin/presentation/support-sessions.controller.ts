import {
  Body,
  Controller,
  Delete,
  HttpCode,
  Param,
  Post,
  Req,
  UseGuards,
  Header,
} from '@nestjs/common';
import type { z } from 'zod';
import { ZodValidationPipe } from '../../../common/http/zod-validation.pipe';
import { SkipTenantGuard } from '../../../common/tenancy/workspace-capability.decorator';
import { SupportSessionService } from '../application/support-session.service';
import { PlatformAccess, PlatformGuard, type AdminRequest } from './platform.guard';
import { id, reasonBody } from './platform.dto';
import { startSupportBody, extendSupportBody } from './support-sessions.dto';

@Controller('admin')
@SkipTenantGuard()
@UseGuards(PlatformGuard)
@PlatformAccess(['super_admin', 'support'])
export class SupportSessionsController {
  constructor(private readonly sessions: SupportSessionService) {}

  @Post('workspaces/:id/support-sessions')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  start(
    @Req() req: AdminRequest,
    @Param('id', new ZodValidationPipe(id)) workspaceId: string,
    @Body(new ZodValidationPipe(startSupportBody)) input: z.infer<typeof startSupportBody>,
  ) {
    return this.sessions.start(req.actor, req.user, workspaceId, input);
  }

  @Post('support-sessions/:id/extend')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  extend(
    @Req() req: AdminRequest,
    @Param('id', new ZodValidationPipe(id)) sessionId: string,
    @Body(new ZodValidationPipe(extendSupportBody)) input: z.infer<typeof extendSupportBody>,
  ) {
    return this.sessions.change(req.actor, req.user, sessionId, 'extend', input);
  }

  @Delete('support-sessions/:id')
  @HttpCode(200)
  end(
    @Req() req: AdminRequest,
    @Param('id', new ZodValidationPipe(id)) sessionId: string,
    @Body(new ZodValidationPipe(reasonBody)) input: z.infer<typeof reasonBody>,
  ) {
    return this.sessions.change(req.actor, req.user, sessionId, 'end', input);
  }
}
