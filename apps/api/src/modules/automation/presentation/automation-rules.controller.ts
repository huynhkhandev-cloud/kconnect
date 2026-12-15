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
  Query,
  Req,
} from '@nestjs/common';
import {
  automationTriggerSchema,
  createAutomationRuleRequestSchema,
  listAutomationRunsQuerySchema,
  objectIdSchema,
  testAutomationRuleRequestSchema,
  updateAutomationRuleRequestSchema,
  type AutomationRuleResponse,
  type AutomationRunResponse,
  type AutomationTemplateResponse,
  type AutomationTestResponse,
  type AutomationTrigger,
  type CreateAutomationRuleRequest,
  type ListAutomationRunsQuery,
  type TestAutomationRuleRequest,
  type UpdateAutomationRuleRequest,
} from '@kconnect/shared';
import type { Request } from 'express';
import { CurrentUser, Roles } from '../../../common/auth/auth.decorator';
import type { AuthenticatedUser } from '../../../common/auth/auth-user.types';
import { EnforceLimit } from '../../../common/billing/billing.decorator';
import { extractHttpAuditContext } from '../../../common/http/request-audit.util';
import { ZodValidationPipe } from '../../../common/http/zod-validation.pipe';
import { AutomationRulesService } from '../application/automation-rules.service';
import { presentAutomationRule, presentAutomationRun } from './automation.presenter';

@Controller('automation-rules')
@Roles('admin')
export class AutomationRulesController {
  constructor(private readonly rulesService: AutomationRulesService) {}

  @Get('templates')
  listTemplates(): AutomationTemplateResponse[] {
    return this.rulesService.listTemplates();
  }

  @Get()
  async listRules(@Query('trigger') rawTrigger?: string): Promise<AutomationRuleResponse[]> {
    const trigger: AutomationTrigger | undefined = rawTrigger
      ? automationTriggerSchema.parse(rawTrigger)
      : undefined;
    const rules = await this.rulesService.listRules(trigger);
    return rules.map(presentAutomationRule);
  }

  @Post()
  @EnforceLimit('automation_rules')
  @HttpCode(HttpStatus.CREATED)
  async createRule(
    @CurrentUser() actor: AuthenticatedUser,
    @Body(new ZodValidationPipe(createAutomationRuleRequestSchema))
    body: CreateAutomationRuleRequest,
    @Req() req: Request,
  ): Promise<AutomationRuleResponse> {
    const created = await this.rulesService.createRule(actor, body, extractHttpAuditContext(req));
    return presentAutomationRule(created);
  }

  @Get(':id')
  async getRule(
    @Param('id', new ZodValidationPipe(objectIdSchema)) id: string,
  ): Promise<AutomationRuleResponse> {
    const rule = await this.rulesService.getRuleById(id);
    return presentAutomationRule(rule);
  }

  @Patch(':id')
  async updateRule(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id', new ZodValidationPipe(objectIdSchema)) id: string,
    @Body(new ZodValidationPipe(updateAutomationRuleRequestSchema))
    body: UpdateAutomationRuleRequest,
    @Req() req: Request,
  ): Promise<AutomationRuleResponse> {
    const updated = await this.rulesService.updateRule(
      actor,
      id,
      body,
      extractHttpAuditContext(req),
    );
    return presentAutomationRule(updated);
  }

  @Delete(':id')
  async deleteRule(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id', new ZodValidationPipe(objectIdSchema)) id: string,
    @Req() req: Request,
  ): Promise<{ deleted: true }> {
    return this.rulesService.deleteRule(actor, id, extractHttpAuditContext(req));
  }

  @Get(':id/runs')
  async listRuns(
    @Param('id', new ZodValidationPipe(objectIdSchema)) id: string,
    @Query(new ZodValidationPipe(listAutomationRunsQuerySchema)) query: ListAutomationRunsQuery,
  ): Promise<AutomationRunResponse[]> {
    const runs = await this.rulesService.listRuns(id, query.limit);
    return runs.map(presentAutomationRun);
  }

  @Post(':id/test')
  @HttpCode(HttpStatus.OK)
  async testRule(
    @Param('id', new ZodValidationPipe(objectIdSchema)) id: string,
    @Body(new ZodValidationPipe(testAutomationRuleRequestSchema)) body: TestAutomationRuleRequest,
  ): Promise<AutomationTestResponse> {
    return this.rulesService.testRule(id, body);
  }
}
