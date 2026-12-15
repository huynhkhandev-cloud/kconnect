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
  Req,
} from '@nestjs/common';
import {
  createRoutingRuleRequestSchema,
  reorderRoutingRulesRequestSchema,
  routingRuleIdParamSchema,
  simulateRoutingRequestSchema,
  updateRoutingRuleRequestSchema,
  type CreateRoutingRuleRequest,
  type ReorderRoutingRulesRequest,
  type RoutingRuleResponse,
  type SimulateRoutingRequest,
  type SimulateRoutingResponse,
  type UpdateRoutingRuleRequest,
} from '@kconnect/shared';
import type { Request } from 'express';
import { CurrentUser, RequirePermissions } from '../../../common/auth/auth.decorator';
import type { AuthenticatedUser } from '../../../common/auth/auth-user.types';
import { EnforceLimit } from '../../../common/billing/billing.decorator';
import { extractHttpAuditContext } from '../../../common/http/request-audit.util';
import { ZodValidationPipe } from '../../../common/http/zod-validation.pipe';
import { RoutingRulesService } from '../application/routing-rules.service';
import { presentRoutingRule } from './routing-rules.presenter';

@Controller('routing-rules')
@RequirePermissions('settings:write')
export class RoutingRulesController {
  constructor(private readonly service: RoutingRulesService) {}

  @Get()
  async list(): Promise<RoutingRuleResponse[]> {
    const rules = await this.service.list(true);
    return rules.map(presentRoutingRule);
  }

  @Post()
  @EnforceLimit('routing_rules')
  @HttpCode(HttpStatus.CREATED)
  async create(
    @CurrentUser() actor: AuthenticatedUser,
    @Body(new ZodValidationPipe(createRoutingRuleRequestSchema))
    body: CreateRoutingRuleRequest,
    @Req() req: Request,
  ): Promise<RoutingRuleResponse> {
    const created = await this.service.create(actor, body, extractHttpAuditContext(req));
    return presentRoutingRule(created);
  }

  @Put('reorder')
  async reorder(
    @CurrentUser() actor: AuthenticatedUser,
    @Body(new ZodValidationPipe(reorderRoutingRulesRequestSchema))
    body: ReorderRoutingRulesRequest,
    @Req() req: Request,
  ): Promise<RoutingRuleResponse[]> {
    const rules = await this.service.reorder(actor, body, extractHttpAuditContext(req));
    return rules.map(presentRoutingRule);
  }

  @Post('simulate')
  @HttpCode(HttpStatus.OK)
  async simulate(
    @Body(new ZodValidationPipe(simulateRoutingRequestSchema))
    body: SimulateRoutingRequest,
  ): Promise<SimulateRoutingResponse> {
    return this.service.simulate(body);
  }

  @Get(':id')
  async getById(
    @Param(new ZodValidationPipe(routingRuleIdParamSchema))
    params: {
      id: string;
    },
  ): Promise<RoutingRuleResponse> {
    const found = await this.service.getById(params.id);
    return presentRoutingRule(found);
  }

  @Patch(':id')
  async update(
    @CurrentUser() actor: AuthenticatedUser,
    @Param(new ZodValidationPipe(routingRuleIdParamSchema))
    params: { id: string },
    @Body(new ZodValidationPipe(updateRoutingRuleRequestSchema))
    body: UpdateRoutingRuleRequest,
    @Req() req: Request,
  ): Promise<RoutingRuleResponse> {
    const updated = await this.service.update(actor, params.id, body, extractHttpAuditContext(req));
    return presentRoutingRule(updated);
  }

  @Delete(':id')
  @HttpCode(HttpStatus.OK)
  async remove(
    @CurrentUser() actor: AuthenticatedUser,
    @Param(new ZodValidationPipe(routingRuleIdParamSchema))
    params: { id: string },
    @Req() req: Request,
  ): Promise<{ deleted: true }> {
    return this.service.remove(actor, params.id, extractHttpAuditContext(req));
  }
}
