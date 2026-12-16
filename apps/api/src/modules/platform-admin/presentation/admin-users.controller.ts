import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { z } from 'zod';
import { ZodValidationPipe } from '../../../common/http/zod-validation.pipe';
import { SkipTenantGuard } from '../../../common/tenancy/workspace-capability.decorator';
import { AdminUsersService } from '../application/admin-users.service';
import { PlatformAccess, PlatformGuard, type AdminRequest } from './platform.guard';
import { id, reasonBody, usersQuery } from './platform.dto';

@Controller('admin/users')
@SkipTenantGuard()
@UseGuards(PlatformGuard)
@PlatformAccess(['super_admin', 'support'])
export class AdminUsersController {
  constructor(private readonly users: AdminUsersService) {}

  @Get()
  list(@Query(new ZodValidationPipe(usersQuery)) query: z.infer<typeof usersQuery>) {
    return this.users.list(query);
  }

  @Post(':id/disable')
  @HttpCode(200)
  disable(
    @Req() req: AdminRequest,
    @Param('id', new ZodValidationPipe(id)) userId: string,
    @Body(new ZodValidationPipe(reasonBody)) body: z.infer<typeof reasonBody>,
  ) {
    return this.users.act(req.actor, userId, 'disable', body.reason);
  }

  @Post(':id/enable')
  @HttpCode(200)
  enable(
    @Req() req: AdminRequest,
    @Param('id', new ZodValidationPipe(id)) userId: string,
    @Body(new ZodValidationPipe(reasonBody)) body: z.infer<typeof reasonBody>,
  ) {
    return this.users.act(req.actor, userId, 'enable', body.reason);
  }

  @Post(':id/force-logout')
  @HttpCode(200)
  forceLogout(
    @Req() req: AdminRequest,
    @Param('id', new ZodValidationPipe(id)) userId: string,
    @Body(new ZodValidationPipe(reasonBody)) body: z.infer<typeof reasonBody>,
  ) {
    return this.users.act(req.actor, userId, 'force_logout', body.reason);
  }

  @Post(':id/reset-password')
  @HttpCode(200)
  resetPassword(
    @Req() req: AdminRequest,
    @Param('id', new ZodValidationPipe(id)) userId: string,
    @Body(new ZodValidationPipe(reasonBody)) body: z.infer<typeof reasonBody>,
  ) {
    return this.users.act(req.actor, userId, 'reset_password', body.reason);
  }

  @Post(':id/reset-2fa')
  @HttpCode(200)
  @PlatformAccess(['super_admin'], true)
  resetTwoFactor(
    @Req() req: AdminRequest,
    @Param('id', new ZodValidationPipe(id)) userId: string,
    @Body(new ZodValidationPipe(reasonBody)) body: z.infer<typeof reasonBody>,
  ) {
    return this.users.act(req.actor, userId, 'reset_2fa', body.reason);
  }
}
