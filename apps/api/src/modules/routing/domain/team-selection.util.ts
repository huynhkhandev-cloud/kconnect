import type { RoutingSelectionSource, TicketPriority } from '@kconnect/shared';
import {
  ConditionEvaluatorRegistry,
  defaultConditionEvaluator,
  type RuleEvaluationContext,
} from '../../../common/rules/condition-evaluator.util';
import type { RoutingRuleEntity } from './routing-rule.entity';

export interface TeamSelectionInput {
  explicitTeamId: string | null;
  rules: readonly RoutingRuleEntity[];
  context: RuleEvaluationContext;
  categoryDefaultTeamLookup: (categoryId: string) => string | null;
  channelDefaultTeamId: string | null;
  globalDefaultTeamId: string | null;
  evaluator?: ConditionEvaluatorRegistry;
}

export interface MatchedRuleTrace {
  ruleId: string;
  ruleName: string;
  stopOnMatch: boolean;
}

export interface TeamSelectionDecision {
  matchedRules: MatchedRuleTrace[];
  winningRuleId: string | null;
  selectedTeamId: string | null;
  selectionSource: RoutingSelectionSource;
  priorityOverride: TicketPriority | null;
  categoryIdOverride: string | null;
  preferredAssigneeId: string | null;
  requiredSkills: string[];
}

/**
 * Pure Step 1 team selection algorithm (docs/08-routing-sla-automation.md §2):
 * 1. Explicit team in request
 * 2. Active routing rules ordered by position ASC (stop_on_match=false composes overrides)
 * 3. Category default team (using overridden or initial category)
 * 4. Channel default team
 * 5. Global default team (app_settings routing.default_team_id)
 */
export function evaluateTeamSelection(input: TeamSelectionInput): TeamSelectionDecision {
  const evaluator = input.evaluator ?? defaultConditionEvaluator;

  if (input.explicitTeamId) {
    return {
      matchedRules: [],
      winningRuleId: null,
      selectedTeamId: input.explicitTeamId,
      selectionSource: 'explicit',
      priorityOverride: null,
      categoryIdOverride: null,
      preferredAssigneeId: null,
      requiredSkills: [],
    };
  }

  const orderedActiveRules = [...input.rules]
    .filter((rule) => rule.isActive)
    .sort((a, b) => a.position - b.position || a.id.localeCompare(b.id));

  const matchedRules: MatchedRuleTrace[] = [];
  let winningRuleId: string | null = null;
  let ruleTeamId: string | null = null;
  let priorityOverride: TicketPriority | null = null;
  let categoryIdOverride: string | null = null;
  let preferredAssigneeId: string | null = null;
  const requiredSkillsSet = new Set<string>();

  for (const rule of orderedActiveRules) {
    // Allow subsequent rules to see overrides contributed by earlier non-stopping rules
    const effectiveContext: RuleEvaluationContext = {
      ...input.context,
      ticket: {
        ...input.context.ticket,
        ...(priorityOverride ? { priority: priorityOverride } : {}),
        ...(categoryIdOverride ? { category_id: categoryIdOverride } : {}),
      },
    };

    if (!evaluator.evaluateGroup(rule.conditions, effectiveContext)) {
      continue;
    }

    matchedRules.push({
      ruleId: rule.id,
      ruleName: rule.name,
      stopOnMatch: rule.stopOnMatch,
    });

    if (rule.target.priority && !priorityOverride) {
      priorityOverride = rule.target.priority;
    }
    if (rule.target.categoryId && !categoryIdOverride) {
      categoryIdOverride = rule.target.categoryId;
    }
    if (rule.target.assigneeId && !preferredAssigneeId) {
      preferredAssigneeId = rule.target.assigneeId;
    }
    if (rule.target.requiredSkills && rule.target.requiredSkills.length > 0) {
      for (const skill of rule.target.requiredSkills) {
        requiredSkillsSet.add(skill);
      }
    }

    if (rule.stopOnMatch) {
      if (rule.target.teamId) {
        ruleTeamId = rule.target.teamId;
        winningRuleId = rule.id;
      } else if (!winningRuleId) {
        winningRuleId = rule.id;
      }
      break;
    } else if (rule.target.teamId && !ruleTeamId) {
      ruleTeamId = rule.target.teamId;
      winningRuleId = rule.id;
    }
  }

  const requiredSkills = Array.from(requiredSkillsSet);

  if (ruleTeamId) {
    return {
      matchedRules,
      winningRuleId,
      selectedTeamId: ruleTeamId,
      selectionSource: 'routing_rule',
      priorityOverride,
      categoryIdOverride,
      preferredAssigneeId,
      requiredSkills,
    };
  }

  const effectiveCategoryId = categoryIdOverride ?? input.context.ticket?.category_id ?? null;
  if (effectiveCategoryId) {
    const catTeamId = input.categoryDefaultTeamLookup(effectiveCategoryId);
    if (catTeamId) {
      return {
        matchedRules,
        winningRuleId,
        selectedTeamId: catTeamId,
        selectionSource: 'category_default',
        priorityOverride,
        categoryIdOverride,
        preferredAssigneeId,
        requiredSkills,
      };
    }
  }

  if (input.channelDefaultTeamId) {
    return {
      matchedRules,
      winningRuleId,
      selectedTeamId: input.channelDefaultTeamId,
      selectionSource: 'channel_default',
      priorityOverride,
      categoryIdOverride,
      preferredAssigneeId,
      requiredSkills,
    };
  }

  if (input.globalDefaultTeamId) {
    return {
      matchedRules,
      winningRuleId,
      selectedTeamId: input.globalDefaultTeamId,
      selectionSource: 'global_default',
      priorityOverride,
      categoryIdOverride,
      preferredAssigneeId,
      requiredSkills,
    };
  }

  return {
    matchedRules,
    winningRuleId,
    selectedTeamId: null,
    selectionSource: 'none',
    priorityOverride,
    categoryIdOverride,
    preferredAssigneeId,
    requiredSkills,
  };
}
