import { AllowSupport } from '../../../common/tenancy/support-access.port';
import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Req,
} from '@nestjs/common';
import {
  acceptWorkspaceInvitationRequestSchema,
  createWorkspaceInvitationRequestSchema,
  transferOwnershipRequestSchema,
  updateWorkspaceMemberRequestSchema,
  updateWorkspaceRequestSchema,
  type AcceptWorkspaceInvitationRequest,
  type CreateWorkspaceInvitationRequest,
  type TransferOwnershipRequest,
  type UpdateWorkspaceMemberRequest,
  type UpdateWorkspaceRequest,
} from '@kconnect/shared';
import type { Request } from 'express';
import { CurrentUser, Public } from '../../../common/auth/auth.decorator';
import type { AuthenticatedUser } from '../../../common/auth/auth-user.types';
import { ZodValidationPipe } from '../../../common/http/zod-validation.pipe';
import type { RequestWithId } from '../../../common/logging/logging.config';
import {
  RequireWorkspaceCapability,
  SkipTenantGuard,
} from '../../../common/tenancy/workspace-capability.decorator';
import type { RequestAuditContext } from '../../users';
import { WorkspacesService } from '../application/workspaces.service';

function extractAuditContext(req: Request): RequestAuditContext {
  const withId = req as RequestWithId;
  return {
    ip: req.ip ?? null,
    userAgent: typeof req.headers['user-agent'] === 'string' ? req.headers['user-agent'] : null,
    requestId: withId.requestId ?? null,
  };
}

@Controller()
export class WorkspacesController {
  constructor(private readonly workspacesService: WorkspacesService) {}

  @Get('me/workspaces')
  @SkipTenantGuard()
  async listMyWorkspaces(@CurrentUser() actor: AuthenticatedUser) {
    return this.workspacesService.listWorkspacesForUser(actor.id);
  }

  @Get('workspaces/current')
  @AllowSupport()
  @RequireWorkspaceCapability('inbox_read')
  async getCurrentWorkspace(@CurrentUser() actor: AuthenticatedUser) {
    return this.workspacesService.getCurrentWorkspace(actor);
  }

  @Patch('workspaces/current')
  @AllowSupport()
  @RequireWorkspaceCapability('inbox_write')
  async updateCurrentWorkspace(
    @CurrentUser() actor: AuthenticatedUser,
    @Body(new ZodValidationPipe(updateWorkspaceRequestSchema)) body: UpdateWorkspaceRequest,
    @Req() req: Request,
  ) {
    return this.workspacesService.updateCurrentWorkspace(actor, body, extractAuditContext(req));
  }

  @Get('workspaces/current/members')
  @AllowSupport()
  @RequireWorkspaceCapability('inbox_read')
  async listMembers(@CurrentUser() actor: AuthenticatedUser) {
    return this.workspacesService.listCurrentMembers(actor);
  }

  @Patch('workspaces/current/members/:memberId')
  @RequireWorkspaceCapability('inbox_write')
  async updateMember(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('memberId') memberId: string,
    @Body(new ZodValidationPipe(updateWorkspaceMemberRequestSchema))
    body: UpdateWorkspaceMemberRequest,
    @Req() req: Request,
  ) {
    return this.workspacesService.updateMember(actor, memberId, body, extractAuditContext(req));
  }

  @Post('workspaces/current/transfer-ownership')
  @RequireWorkspaceCapability('inbox_write')
  @HttpCode(HttpStatus.OK)
  async transferOwnership(
    @CurrentUser() actor: AuthenticatedUser,
    @Body(new ZodValidationPipe(transferOwnershipRequestSchema)) body: TransferOwnershipRequest,
    @Req() req: Request,
  ) {
    return this.workspacesService.transferOwnership(actor, body, extractAuditContext(req));
  }

  @Post('workspaces/current/invitations')
  @RequireWorkspaceCapability('invite_members')
  async createInvitation(
    @CurrentUser() actor: AuthenticatedUser,
    @Body(new ZodValidationPipe(createWorkspaceInvitationRequestSchema))
    body: CreateWorkspaceInvitationRequest,
    @Req() req: Request,
  ) {
    return this.workspacesService.createInvitation(actor, body, extractAuditContext(req));
  }

  @Get('workspaces/current/invitations')
  @RequireWorkspaceCapability('inbox_read')
  async listInvitations(@CurrentUser() actor: AuthenticatedUser) {
    return this.workspacesService.listPendingInvitations(actor);
  }

  @Delete('workspaces/current/invitations/:invitationId')
  @RequireWorkspaceCapability('inbox_write')
  async revokeInvitation(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('invitationId') invitationId: string,
    @Req() req: Request,
  ) {
    return this.workspacesService.revokeInvitation(actor, invitationId, extractAuditContext(req));
  }

  @Post('workspaces/invitations/accept')
  @Public()
  @HttpCode(HttpStatus.OK)
  async acceptInvitation(
    @Body(new ZodValidationPipe(acceptWorkspaceInvitationRequestSchema))
    body: AcceptWorkspaceInvitationRequest,
    @Req() req: Request,
  ) {
    return this.workspacesService.acceptInvitation(body, extractAuditContext(req));
  }
}
