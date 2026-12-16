import {
  Body,
  Controller,
  Get,
  Post,
  Put,
  Query,
  Param,
  HttpCode,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { z } from 'zod';
import { ZodValidationPipe } from '../../../common/http/zod-validation.pipe';
import { SkipTenantGuard } from '../../../common/tenancy/workspace-capability.decorator';
import { AdminWorkspacesService } from '../application/admin-workspaces.service';
import { PlatformAccess, PlatformGuard, type AdminRequest } from './platform.guard';
import { id, reasonBody } from './platform.dto';
import {
  workspacesQuery,
  ownerBody,
  destructiveBody,
  trialBody,
  changePlanBody,
  grantBody,
  overridesBody,
} from './admin-workspaces.dto';

@Controller('admin/workspaces')
@SkipTenantGuard()
@UseGuards(PlatformGuard)
@PlatformAccess(['super_admin'])
export class AdminWorkspacesController {
  constructor(private readonly workspaces: AdminWorkspacesService) {}

  @Get()
  @PlatformAccess(['super_admin', 'support', 'finance'])
  list(
    @Req() req: AdminRequest,
    @Query(new ZodValidationPipe(workspacesQuery)) query: z.infer<typeof workspacesQuery>,
  ) {
    return this.workspaces.list(req.actor, query);
  }

  @Get(':id')
  @PlatformAccess(['super_admin', 'support', 'finance'])
  detail(@Req() req: AdminRequest, @Param('id', new ZodValidationPipe(id)) workspaceId: string) {
    return this.workspaces.detail(req.actor, workspaceId);
  }

  @Post(':id/suspend')
  @HttpCode(200)
  suspend(
    @Req() req: AdminRequest,
    @Param('id', new ZodValidationPipe(id)) workspaceId: string,
    @Body(new ZodValidationPipe(destructiveBody)) body: z.infer<typeof destructiveBody>,
  ) {
    return this.workspaces.changeStatus(
      req.actor,
      workspaceId,
      'suspend',
      body.reason,
      body.confirm_slug,
    );
  }

  @Post(':id/unsuspend')
  @HttpCode(200)
  unsuspend(
    @Req() req: AdminRequest,
    @Param('id', new ZodValidationPipe(id)) workspaceId: string,
    @Body(new ZodValidationPipe(reasonBody)) body: z.infer<typeof reasonBody>,
  ) {
    return this.workspaces.changeStatus(req.actor, workspaceId, 'unsuspend', body.reason);
  }

  @Post(':id/schedule-deletion')
  @HttpCode(200)
  @PlatformAccess(['super_admin'], true)
  scheduleDeletion(
    @Req() req: AdminRequest,
    @Param('id', new ZodValidationPipe(id)) workspaceId: string,
    @Body(new ZodValidationPipe(destructiveBody)) body: z.infer<typeof destructiveBody>,
  ) {
    return this.workspaces.changeStatus(
      req.actor,
      workspaceId,
      'schedule_deletion',
      body.reason,
      body.confirm_slug,
    );
  }

  @Post(':id/cancel-deletion')
  @HttpCode(200)
  cancelDeletion(
    @Req() req: AdminRequest,
    @Param('id', new ZodValidationPipe(id)) workspaceId: string,
    @Body(new ZodValidationPipe(reasonBody)) body: z.infer<typeof reasonBody>,
  ) {
    return this.workspaces.changeStatus(req.actor, workspaceId, 'cancel_deletion', body.reason);
  }

  @Post(':id/change-owner')
  @HttpCode(200)
  @PlatformAccess(['super_admin'], true)
  changeOwner(
    @Req() req: AdminRequest,
    @Param('id', new ZodValidationPipe(id)) workspaceId: string,
    @Body(new ZodValidationPipe(ownerBody)) body: z.infer<typeof ownerBody>,
  ) {
    return this.workspaces.changeOwner(req.actor, workspaceId, body);
  }

  @Post(':id/extend-trial')
  @HttpCode(200)
  extendTrial(
    @Req() req: AdminRequest,
    @Param('id', new ZodValidationPipe(id)) workspaceId: string,
    @Body(new ZodValidationPipe(trialBody)) body: z.infer<typeof trialBody>,
  ) {
    return this.workspaces.extendTrial(req.actor, workspaceId, body);
  }

  @Post(':id/change-plan')
  @HttpCode(200)
  @PlatformAccess(['super_admin', 'finance'])
  changePlan(
    @Req() req: AdminRequest,
    @Param('id', new ZodValidationPipe(id)) workspaceId: string,
    @Body(new ZodValidationPipe(changePlanBody)) body: z.infer<typeof changePlanBody>,
  ) {
    return this.workspaces.changePlan(req.actor, workspaceId, body);
  }

  @Post(':id/grants')
  @HttpCode(200)
  @PlatformAccess(['super_admin', 'finance'])
  grant(
    @Req() req: AdminRequest,
    @Param('id', new ZodValidationPipe(id)) workspaceId: string,
    @Body(new ZodValidationPipe(grantBody)) body: z.infer<typeof grantBody>,
  ) {
    return this.workspaces.grant(req.actor, workspaceId, body);
  }

  @Put(':id/overrides')
  @HttpCode(200)
  @PlatformAccess(['super_admin', 'finance'])
  overrides(
    @Req() req: AdminRequest,
    @Param('id', new ZodValidationPipe(id)) workspaceId: string,
    @Body(new ZodValidationPipe(overridesBody)) body: z.infer<typeof overridesBody>,
  ) {
    return this.workspaces.overrides(req.actor, workspaceId, body);
  }
}
