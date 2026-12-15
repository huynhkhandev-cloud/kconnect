import type { AutomationActionType } from '@kconnect/shared';
import type { z } from 'zod';

export interface AutomationActionExecutionContext {
  ruleId: string;
  ruleName: string;
  ticketId: string;
  depth: number;
  chainId: string;
}

export interface ActionExecutor<TParams = Record<string, unknown>> {
  readonly type: AutomationActionType;
  readonly paramsSchema: z.ZodType<TParams>;
  execute(ctx: AutomationActionExecutionContext, params: TParams): Promise<Record<string, unknown>>;
  describe(params: TParams): string;
}

export class ActionExecutorRegistry {
  private readonly executors = new Map<AutomationActionType, ActionExecutor<unknown>>();

  register<TParams>(executor: ActionExecutor<TParams>): void {
    this.executors.set(executor.type, executor);
  }

  get(type: AutomationActionType): ActionExecutor<unknown> | undefined {
    return this.executors.get(type);
  }

  has(type: AutomationActionType): boolean {
    return this.executors.has(type);
  }

  listTypes(): AutomationActionType[] {
    return Array.from(this.executors.keys());
  }
}
