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
  Put,
  Query,
  Req,
} from '@nestjs/common';
import {
  addTeamMemberRequestSchema,
  createTeamRequestSchema,
  deleteTeamQuerySchema,
  listTeamsQuerySchema,
  objectIdSchema,
  replaceTeamMembersRequestSchema,
  updateTeamRequestSchema,
  type AddTeamMemberRequest,
  type CreateTeamRequest,
  type DeleteTeamQuery,
  type ListTeamsQuery,
  type ReplaceTeamMembersRequest,
  type TeamMemberResponse,
  type TeamResponse,
  type TeamStatsResponse,
  type UpdateTeamRequest,
} from '@kconnect/shared';
import type { Request } from 'express';
import { CurrentUser, Roles } from '../../../common/auth/auth.decorator';
import type { AuthenticatedUser } from '../../../common/auth/auth-user.types';
import { EnforceLimit } from '../../../common/billing/billing.decorator';
import { ZodValidationPipe } from '../../../common/http/zod-validation.pipe';
import type { RequestWithId } from '../../../common/logging/logging.config';
import type { RequestAuditContext } from '../../users';
import { TeamsService } from '../application/teams.service';
import { presentTeam, presentTeamMember, presentTeamStats } from './teams.presenter';

function extractAuditContext(req: Request): RequestAuditContext {
  const withId = req as RequestWithId;
  return {
    ip: req.ip ?? null,
    userAgent: typeof req.headers['user-agent'] === 'string' ? req.headers['user-agent'] : null,
    requestId: withId.requestId ?? null,
  };
}

@Controller('teams')
export class TeamsController {
  constructor(private readonly teamsService: TeamsService) {}

  @Get()
  async listTeams(
    @CurrentUser() actor: AuthenticatedUser,
    @Query(new ZodValidationPipe(listTeamsQuerySchema)) query: ListTeamsQuery,
  ): Promise<TeamResponse[]> {
    const teams = await this.teamsService.listTeams(actor, query);
    return teams.map(presentTeam);
  }

  @Post()
  @Roles('admin')
  @EnforceLimit('teams')
  @HttpCode(HttpStatus.CREATED)
  async createTeam(
    @CurrentUser() actor: AuthenticatedUser,
    @Body(new ZodValidationPipe(createTeamRequestSchema)) body: CreateTeamRequest,
    @Req() req: Request,
  ): Promise<TeamResponse> {
    const team = await this.teamsService.createTeam(actor, body, extractAuditContext(req));
    return presentTeam(team);
  }

  @Get(':id')
  async getTeam(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id', new ZodValidationPipe(objectIdSchema)) id: string,
  ): Promise<TeamResponse> {
    const team = await this.teamsService.getTeamById(actor, id);
    return presentTeam(team);
  }

  @Patch(':id')
  @Roles('admin')
  async updateTeam(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id', new ZodValidationPipe(objectIdSchema)) id: string,
    @Body(new ZodValidationPipe(updateTeamRequestSchema)) body: UpdateTeamRequest,
    @Req() req: Request,
  ): Promise<TeamResponse> {
    const team = await this.teamsService.updateTeam(actor, id, body, extractAuditContext(req));
    return presentTeam(team);
  }

  @Delete(':id')
  @Roles('admin')
  async deleteTeam(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id', new ZodValidationPipe(objectIdSchema)) id: string,
    @Query(new ZodValidationPipe(deleteTeamQuerySchema)) query: DeleteTeamQuery,
    @Req() req: Request,
  ): Promise<{ deleted: true }> {
    return this.teamsService.deleteTeam(
      actor,
      id,
      query.reassign_to_team_id,
      extractAuditContext(req),
    );
  }

  @Get(':id/members')
  async listMembers(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id', new ZodValidationPipe(objectIdSchema)) id: string,
  ): Promise<TeamMemberResponse[]> {
    const members = await this.teamsService.listMembers(actor, id);
    return members.map(presentTeamMember);
  }

  @Put(':id/members')
  async replaceMembers(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id', new ZodValidationPipe(objectIdSchema)) id: string,
    @Body(new ZodValidationPipe(replaceTeamMembersRequestSchema)) body: ReplaceTeamMembersRequest,
    @Req() req: Request,
  ): Promise<TeamMemberResponse[]> {
    const members = await this.teamsService.replaceMembers(
      actor,
      id,
      body,
      extractAuditContext(req),
    );
    return members.map(presentTeamMember);
  }

  @Post(':id/members')
  @Roles('admin')
  @HttpCode(HttpStatus.CREATED)
  async addMember(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id', new ZodValidationPipe(objectIdSchema)) id: string,
    @Body(new ZodValidationPipe(addTeamMemberRequestSchema)) body: AddTeamMemberRequest,
    @Req() req: Request,
  ): Promise<TeamMemberResponse> {
    const member = await this.teamsService.addMember(actor, id, body, extractAuditContext(req));
    return presentTeamMember(member);
  }

  @Delete(':id/members/:userId')
  @Roles('admin')
  async removeMember(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id', new ZodValidationPipe(objectIdSchema)) id: string,
    @Param('userId', new ZodValidationPipe(objectIdSchema)) userId: string,
    @Req() req: Request,
  ): Promise<{ removed: true }> {
    return this.teamsService.removeMember(actor, id, userId, extractAuditContext(req));
  }

  @Get(':id/stats')
  async getTeamStats(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id', new ZodValidationPipe(objectIdSchema)) id: string,
  ): Promise<TeamStatsResponse> {
    const stats = await this.teamsService.getTeamStats(actor, id);
    return presentTeamStats(stats);
  }
}
