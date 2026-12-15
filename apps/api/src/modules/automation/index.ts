export { AutomationModule } from './automation.module';
export { AutomationRulesService } from './application/automation-rules.service';
export { AutomationEngineService } from './application/automation-engine.service';
export { ActionExecutorsService } from './application/action-executors.service';
export { TicketIdleJob } from './application/ticket-idle.job';
export {
  AUTOMATION_RULE_REPOSITORY,
  AUTOMATION_RUN_REPOSITORY,
  type AutomationRuleRepository,
  type AutomationRunRepository,
} from './domain/automation-rule.repository';
export type { AutomationRuleEntity, AutomationRunEntity } from './domain/automation-rule.entity';
export {
  ActionExecutorRegistry,
  type ActionExecutor,
  type AutomationActionExecutionContext,
} from './domain/action-executor.port';
export { AUTOMATION_RULE_TEMPLATES } from './domain/automation-templates.constants';
