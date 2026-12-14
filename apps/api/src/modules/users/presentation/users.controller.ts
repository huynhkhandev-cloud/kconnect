import {
  Body,
  Controller,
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
  createUserRequestSchema,
  listUsersQuerySchema,
  objectIdSchema,
  updateAvailabilityRequestSchema,
  updateUserRequestSchema,
  type CreateUserRequest,
  type ListUsersQuery,
  type UpdateAvailabilityRequest,
  type UpdateUserRequest,
  type UserResponse,
} from '@kconnect/shared';
import type { Request } from 'express';
import { CurrentUser, Roles } from '../../../common/auth/auth.decorator';
import type { AuthenticatedUser } from '../../../common/auth/auth-user.types';
import { withPageMeta } from '../../../common/http/envelope.decorator';
import { ZodValidationPipe } from '../../../common/http/zod-validation.pipe';
import type { RequestWithId } from '../../../common/logging/logging.config';
import { UsersService, type RequestAuditContext } from '../application/users.service';
import { presentUser } from './users.presenter';

function extractAuditContext(req: Request): RequestAuditContext {
  const withId = req as RequestWithId;
  return {
    ip: req.ip ?? null,
    userAgent: typeof req.headers['user-agent'] === 'string' ? req.headers['user-agent'] : null,
    requestId: withId.requestId ?? null,
  };
}

@Controller('users')
export class UsersController {
  constructor(private readonly usersService: UsersService) {}

  @Get()
  @Roles('manager', 'admin')
  async listUsers(@Query(new ZodValidationPipe(listUsersQuerySchema)) query: ListUsersQuery) {
    const result = await this.usersService.listUsers(query);
    return withPageMeta(result.items.map(presentUser), {
      page: result.page,
      limit: result.limit,
      total: result.total,
    });
  }

  @Post()
  @Roles('admin')
  @HttpCode(HttpStatus.CREATED)
  async createUser(
    @Body(new ZodValidationPipe(createUserRequestSchema)) body: CreateUserRequest,
    @CurrentUser() actor: AuthenticatedUser,
    @Req() req: Request,
  ): Promise<UserResponse> {
    const user = await this.usersService.createUser(body, actor, extractAuditContext(req));
    return presentUser(user);
  }

  @Put('me/availability')
  async updateMyAvailability(
    @Body(new ZodValidationPipe(updateAvailabilityRequestSchema)) body: UpdateAvailabilityRequest,
    @CurrentUser() actor: AuthenticatedUser,
  ): Promise<UserResponse> {
    const user = await this.usersService.updateMyAvailability(actor, body.availability);
    return presentUser(user);
  }

  @Get(':id')
  async getUser(
    @Param('id', new ZodValidationPipe(objectIdSchema)) id: string,
  ): Promise<UserResponse> {
    const user = await this.usersService.getUserById(id);
    return presentUser(user);
  }

  @Patch(':id')
  async updateUser(
    @Param('id', new ZodValidationPipe(objectIdSchema)) id: string,
    @Body(new ZodValidationPipe(updateUserRequestSchema)) body: UpdateUserRequest,
    @CurrentUser() actor: AuthenticatedUser,
    @Req() req: Request,
  ): Promise<UserResponse> {
    const user = await this.usersService.updateUser(id, body, actor, extractAuditContext(req));
    return presentUser(user);
  }

  @Post(':id/disable')
  @Roles('admin')
  @HttpCode(HttpStatus.OK)
  async disableUser(
    @Param('id', new ZodValidationPipe(objectIdSchema)) id: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Req() req: Request,
  ): Promise<UserResponse> {
    const user = await this.usersService.disableUser(id, actor, extractAuditContext(req));
    return presentUser(user);
  }

  @Post(':id/enable')
  @Roles('admin')
  @HttpCode(HttpStatus.OK)
  async enableUser(
    @Param('id', new ZodValidationPipe(objectIdSchema)) id: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Req() req: Request,
  ): Promise<UserResponse> {
    const user = await this.usersService.enableUser(id, actor, extractAuditContext(req));
    return presentUser(user);
  }
}
