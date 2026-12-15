export { RoutingModule } from './routing.module';
export { AssignmentStrategiesService } from './application/assignment-strategies.service';
export { RoutingRulesService } from './application/routing-rules.service';
export { RoutingOrchestratorService } from './application/routing-orchestrator.service';
export { QueueDrainerJob, type QueueDrainReport } from './application/queue-drainer.job';
export {
  LoadReconcilerJob,
  type LoadDriftEntry,
  type LoadReconcilerReport,
} from './application/load-reconciler.job';
export {
  ROUTING_RULE_REPOSITORY,
  type RoutingRuleRepository,
} from './domain/routing-rule.repository';
export type { RoutingRuleEntity, RoutingRuleTarget } from './domain/routing-rule.entity';
export {
  AssignmentStrategyRegistry,
  type AssignmentContext,
  type AssignmentStrategy,
} from './domain/assignment-strategy.port';
export {
  evaluateTeamSelection,
  type TeamSelectionDecision,
  type TeamSelectionInput,
} from './domain/team-selection.util';
