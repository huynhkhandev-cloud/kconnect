import { Inject, Injectable } from '@nestjs/common';
import {
  addNoteActionParamsSchema,
  assignActionParamsSchema,
  changeStatusActionParamsSchema,
  closeTicketActionParamsSchema,
  escalateActionParamsSchema,
  notifyActionParamsSchema,
  objectIdSchema,
  sendCannedActionParamsSchema,
  setFieldActionParamsSchema,
  setFieldPriorityValueSchema,
  setTeamActionParamsSchema,
  tagActionParamsSchema,
} from '@kconnect/shared';
import type { AuthenticatedUser } from '../../../common/auth/auth-user.types';
import { getPermissionsForRole } from '../../../common/auth/permission-matrix.constants';
import { AppError } from '../../../common/errors/app-error.util';
import { CONTACT_REPOSITORY, type ContactRepository } from '../../contacts';
import { NotificationsService } from '../../notifications';
import { RoutingOrchestratorService } from '../../routing';
import { CANNED_RESPONSE_REPOSITORY, type CannedResponseRepository } from '../../settings';
import { TEAM_REPOSITORY, type TeamRepository } from '../../teams';
import {
  MessagesService,
  TICKET_REPOSITORY,
  TicketAssignmentService,
  TicketsService,
  type TicketRepository,
} from '../../tickets';
import { USER_REPOSITORY, type UserRepository } from '../../users';
import {
  ActionExecutorRegistry,
  type AutomationActionExecutionContext,
} from '../domain/action-executor.port';

function createAutomationActor(ruleId: string): AuthenticatedUser {
  return {
    id: ruleId,
    role: 'admin',
    sid: `automation:${ruleId}`,
    permissions: getPermissionsForRole('admin'),
    teamMemberships: [],
  };
}

function renderTemplateVariables(template: string, vars: Record<string, string>): string {
  return template.replace(
    /\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g,
    (_match, key: string) => vars[key] ?? '',
  );
}

@Injectable()
export class ActionExecutorsService {
  readonly registry = new ActionExecutorRegistry();

  constructor(
    private readonly ticketsService: TicketsService,
    private readonly assignmentService: TicketAssignmentService,
    private readonly messagesService: MessagesService,
    private readonly routingOrchestrator: RoutingOrchestratorService,
    private readonly notificationsService: NotificationsService,
    @Inject(TICKET_REPOSITORY)
    private readonly ticketRepo: TicketRepository,
    @Inject(CONTACT_REPOSITORY)
    private readonly contactRepo: ContactRepository,
    @Inject(TEAM_REPOSITORY)
    private readonly teamRepo: TeamRepository,
    @Inject(USER_REPOSITORY)
    private readonly userRepo: UserRepository,
    @Inject(CANNED_RESPONSE_REPOSITORY)
    private readonly cannedRepo: CannedResponseRepository,
  ) {
    this.registerBuiltInExecutors();
  }

  private registerBuiltInExecutors(): void {
    this.registry.register({
      type: 'set_field',
      paramsSchema: setFieldActionParamsSchema,
      describe: (p) => `Set ${p.field} = ${JSON.stringify(p.value)}`,
      execute: async (ctx, params) => this.executeSetField(ctx, params.field, params.value),
    });

    this.registry.register({
      type: 'add_tag',
      paramsSchema: tagActionParamsSchema,
      describe: (p) => `Add tag ${p.tag_id}`,
      execute: async (ctx, params) => {
        const ticket = await this.requireTicket(ctx.ticketId);
        if (ticket.tagIds.includes(params.tag_id)) {
          return { skipped: 'already_present', tag_id: params.tag_id };
        }
        await this.ticketsService.updateTicket(
          createAutomationActor(ctx.ruleId),
          ticket.id,
          { tag_ids: [...ticket.tagIds, params.tag_id] },
          { ruleId: ctx.ruleId, depth: ctx.depth, chainId: ctx.chainId },
        );
        return { added_tag_id: params.tag_id };
      },
    });

    this.registry.register({
      type: 'remove_tag',
      paramsSchema: tagActionParamsSchema,
      describe: (p) => `Remove tag ${p.tag_id}`,
      execute: async (ctx, params) => {
        const ticket = await this.requireTicket(ctx.ticketId);
        if (!ticket.tagIds.includes(params.tag_id)) {
          return { skipped: 'not_present', tag_id: params.tag_id };
        }
        await this.ticketsService.updateTicket(
          createAutomationActor(ctx.ruleId),
          ticket.id,
          { tag_ids: ticket.tagIds.filter((id) => id !== params.tag_id) },
          { ruleId: ctx.ruleId, depth: ctx.depth, chainId: ctx.chainId },
        );
        return { removed_tag_id: params.tag_id };
      },
    });

    this.registry.register({
      type: 'set_team',
      paramsSchema: setTeamActionParamsSchema,
      describe: (p) => `Set team ${p.team_id}`,
      execute: async (ctx, params) => {
        const ticket = await this.requireTicket(ctx.ticketId);
        const team = await this.teamRepo.findById(params.team_id);
        if (!team || !team.isActive) {
          throw new AppError('team_not_found', `Target team ${params.team_id} not found`);
        }
        if (ticket.teamId === team.id) {
          return { skipped: 'already_in_team', team_id: team.id };
        }
        if (ticket.status === 'new' && !ticket.assigneeId) {
          await this.ticketRepo.applyRoutingDecision(ticket.id, { teamId: team.id });
          await this.ticketRepo.recordActivity({
            ticketId: ticket.id,
            type: 'rule_applied',
            actorType: 'automation',
            actorId: ctx.ruleId,
            payload: { rule_id: ctx.ruleId, action: 'set_team', team_id: team.id },
          });
          return { team_id: team.id };
        }
        await this.assignmentService.transferTicket(createAutomationActor(ctx.ruleId), ticket.id, {
          team_id: team.id,
          note: `Automated team assignment by rule "${ctx.ruleName}"`,
        });
        return { team_id: team.id };
      },
    });

    this.registry.register({
      type: 'assign',
      paramsSchema: assignActionParamsSchema,
      describe: (p) =>
        p.mode === 'strategy'
          ? 'Assign using team strategy'
          : `Assign to agent ${p.assignee_id ?? 'unassigned'}`,
      execute: async (ctx, params) => {
        const ticket = await this.requireTicket(ctx.ticketId);
        if (params.mode === 'strategy') {
          if (!ticket.teamId) {
            throw new AppError(
              'business_rule_violated',
              'Cannot run assignment strategy on a ticket with no team',
            );
          }
          const res = await this.routingOrchestrator.assignTicketToTeam(ticket.id, ticket.teamId);
          return {
            assigned: res.assigned,
            assignee_id: res.assigneeId,
            queued: res.queued,
            reason: res.reason,
          };
        }

        if (!params.assignee_id) {
          throw new AppError(
            'validation_failed',
            'assign action in agent mode requires assignee_id',
          );
        }
        if (ticket.assigneeId === params.assignee_id) {
          return { skipped: 'already_assigned', assignee_id: params.assignee_id };
        }
        await this.assignmentService.assignTicket(
          createAutomationActor(ctx.ruleId),
          ticket.id,
          { assignee_id: params.assignee_id },
          { ruleId: ctx.ruleId, depth: ctx.depth, chainId: ctx.chainId },
        );
        return { assignee_id: params.assignee_id };
      },
    });

    this.registry.register({
      type: 'change_status',
      paramsSchema: changeStatusActionParamsSchema,
      describe: (p) => `Change status to ${p.status}`,
      execute: async (ctx, params) => {
        const ticket = await this.requireTicket(ctx.ticketId);
        if (ticket.status === params.status) {
          return { skipped: 'already_in_status', status: params.status };
        }
        await this.ticketsService.changeStatus(
          createAutomationActor(ctx.ruleId),
          ticket.id,
          { status: params.status, reason: params.reason },
          { ruleId: ctx.ruleId, depth: ctx.depth, chainId: ctx.chainId },
        );
        return { from: ticket.status, to: params.status };
      },
    });

    this.registry.register({
      type: 'close_ticket',
      paramsSchema: closeTicketActionParamsSchema,
      describe: (p) => `Close ticket${p.reason ? ` (${p.reason})` : ''}`,
      execute: async (ctx, params) => {
        const ticket = await this.requireTicket(ctx.ticketId);
        if (ticket.status === 'closed') {
          return { skipped: 'already_closed' };
        }
        await this.ticketsService.changeStatus(
          createAutomationActor(ctx.ruleId),
          ticket.id,
          { status: 'closed', reason: params.reason ?? `Closed by rule "${ctx.ruleName}"` },
          { ruleId: ctx.ruleId, depth: ctx.depth, chainId: ctx.chainId },
        );
        return { from: ticket.status, to: 'closed' };
      },
    });

    this.registry.register({
      type: 'add_note',
      paramsSchema: addNoteActionParamsSchema,
      describe: (p) => `Add internal note (${p.content.slice(0, 40)})`,
      execute: async (ctx, params) => {
        const res = await this.messagesService.sendMessageAsAutomation({
          ruleId: ctx.ruleId,
          ticketId: ctx.ticketId,
          type: 'note',
          content: params.content,
          depth: ctx.depth,
          chainId: ctx.chainId,
        });
        return { message_id: res.message.id };
      },
    });

    this.registry.register({
      type: 'send_canned',
      paramsSchema: sendCannedActionParamsSchema,
      describe: (p) =>
        p.shortcut
          ? `Send canned response /${p.shortcut}`
          : p.canned_response_id
            ? `Send canned response ${p.canned_response_id}`
            : `Send automated reply`,
      execute: async (ctx, params) => {
        const ticket = await this.requireTicket(ctx.ticketId);
        let templateContent = params.content ?? '';

        if (!templateContent && params.canned_response_id) {
          const found = await this.cannedRepo.findById(params.canned_response_id);
          if (!found) {
            throw new AppError('not_found', 'Canned response not found');
          }
          templateContent = found.content;
        } else if (!templateContent && params.shortcut) {
          const matches = await this.cannedRepo.listVisible({
            allowedTeamIds: 'all',
            ownerUserId: ctx.ruleId,
            q: params.shortcut,
          });
          const exact = matches.find(
            (c) => c.shortcut.toLowerCase() === params.shortcut!.toLowerCase(),
          );
          if (!exact) {
            throw new AppError('not_found', `Canned response "${params.shortcut}" not found`);
          }
          templateContent = exact.content;
        }

        const contact = await this.contactRepo.findById(ticket.contactId);
        const rendered = renderTemplateVariables(templateContent, {
          contact_name: contact?.name ?? 'Customer',
          ticket_code: ticket.code,
          ticket_subject: ticket.subject,
        });

        const res = await this.messagesService.sendMessageAsAutomation({
          ruleId: ctx.ruleId,
          ticketId: ticket.id,
          type: 'text',
          content: rendered,
          depth: ctx.depth,
          chainId: ctx.chainId,
        });
        return { message_id: res.message.id };
      },
    });

    this.registry.register({
      type: 'notify',
      paramsSchema: notifyActionParamsSchema,
      describe: (p) => `Notify ${p.target}${p.template ? ` (${p.template})` : ''}`,
      execute: async (ctx, params) => {
        const ticket = await this.requireTicket(ctx.ticketId);
        const recipientIds = await this.resolveNotificationRecipients(
          ticket.teamId,
          ticket.assigneeId,
          params,
        );
        for (const userId of recipientIds) {
          await this.notificationsService.createForUser({
            userId,
            type: 'automation_alert',
            ticketId: ticket.id,
            payload: {
              rule_id: ctx.ruleId,
              rule_name: ctx.ruleName,
              ticket_code: ticket.code,
              template: params.template ?? null,
              message: params.message ?? `Automation rule "${ctx.ruleName}" triggered`,
            },
          });
        }
        return { notified_user_ids: recipientIds };
      },
    });

    this.registry.register({
      type: 'escalate',
      paramsSchema: escalateActionParamsSchema,
      describe: (p) => `Escalate (L${p.level}): ${p.reason}`,
      execute: async (ctx, params) => {
        const ticket = await this.requireTicket(ctx.ticketId);
        const actor = createAutomationActor(ctx.ruleId);
        const autoCtx = { ruleId: ctx.ruleId, depth: ctx.depth, chainId: ctx.chainId };

        const priorityLadder = ['low', 'normal', 'high', 'urgent'] as const;
        const prevPriority = ticket.priority;
        let nextPriority = ticket.priority;

        if (params.bump_priority) {
          const idx = priorityLadder.indexOf(ticket.priority);
          const bumped = priorityLadder[Math.min(priorityLadder.length - 1, idx + 1)]!;
          if (bumped !== ticket.priority) {
            await this.ticketsService.updateTicket(actor, ticket.id, { priority: bumped }, autoCtx);
            nextPriority = bumped;
          }
        }

        let targetTeamId = ticket.teamId;
        if (params.target_team_id && params.target_team_id !== ticket.teamId) {
          await this.ticketRepo.applyRoutingDecision(ticket.id, { teamId: params.target_team_id });
          targetTeamId = params.target_team_id;
        }

        let reassignedTo: string | null = null;
        if (params.reassign_strategy && targetTeamId) {
          const result = await this.routingOrchestrator.assignTicketToTeam(
            ticket.id,
            targetTeamId,
            {
              excludeUserIds: ticket.assigneeId ? [ticket.assigneeId] : [],
              ruleId: ctx.ruleId,
            },
          );
          reassignedTo = result.assigneeId;
        }

        const recipientSet = new Set<string>();
        for (const target of params.notify_targets) {
          if (target === 'followers') {
            for (const fid of ticket.followerIds) {
              recipientSet.add(fid);
            }
          } else {
            const ids = await this.resolveNotificationRecipients(targetTeamId, ticket.assigneeId, {
              target,
            });
            for (const id of ids) recipientSet.add(id);
          }
        }

        const notifiedUserIds = Array.from(recipientSet);
        for (const userId of notifiedUserIds) {
          await this.notificationsService.createForUser({
            userId,
            type: 'automation_alert',
            ticketId: ticket.id,
            payload: {
              rule_id: ctx.ruleId,
              rule_name: ctx.ruleName,
              ticket_code: ticket.code,
              template: `escalation_l${params.level}`,
              level: params.level,
              message: params.reason,
            },
          });
        }

        await this.ticketRepo.recordActivity({
          ticketId: ticket.id,
          type: 'escalated',
          actorType: 'automation',
          actorId: ctx.ruleId,
          payload: {
            rule_id: ctx.ruleId,
            rule_name: ctx.ruleName,
            level: params.level,
            reason: params.reason,
            previous_priority: prevPriority,
            new_priority: nextPriority,
            reassigned_to: reassignedTo,
            notified_count: notifiedUserIds.length,
          },
        });

        return {
          level: params.level,
          previous_priority: prevPriority,
          new_priority: nextPriority,
          reassigned_to: reassignedTo,
          notified_user_ids: notifiedUserIds,
        };
      },
    });
  }

  private async executeSetField(
    ctx: AutomationActionExecutionContext,
    field: string,
    value: unknown,
  ): Promise<Record<string, unknown>> {
    const ticket = await this.requireTicket(ctx.ticketId);
    const actor = createAutomationActor(ctx.ruleId);
    const autoCtx = { ruleId: ctx.ruleId, depth: ctx.depth, chainId: ctx.chainId };

    if (field === 'priority') {
      const parsed = setFieldPriorityValueSchema.safeParse(value);
      if (!parsed.success) {
        throw new AppError('validation_failed', `Invalid priority value: ${String(value)}`);
      }
      if (ticket.priority === parsed.data) {
        return { skipped: 'unchanged', field, value: parsed.data };
      }
      await this.ticketsService.updateTicket(actor, ticket.id, { priority: parsed.data }, autoCtx);
      return { field, from: ticket.priority, to: parsed.data };
    }

    if (field === 'category_id') {
      const parsed = objectIdSchema.nullable().safeParse(value);
      if (!parsed.success) {
        throw new AppError('validation_failed', `Invalid category_id value: ${String(value)}`);
      }
      if (ticket.categoryId === parsed.data) {
        return { skipped: 'unchanged', field, value: parsed.data };
      }
      await this.ticketsService.updateTicket(
        actor,
        ticket.id,
        { category_id: parsed.data },
        autoCtx,
      );
      return { field, from: ticket.categoryId, to: parsed.data };
    }

    if (field.startsWith('custom_fields.')) {
      const customKey = field.slice('custom_fields.'.length);
      if (!customKey) {
        throw new AppError('validation_failed', 'Missing custom field key');
      }
      await this.ticketsService.updateTicket(
        actor,
        ticket.id,
        { custom_fields: { [customKey]: value } },
        autoCtx,
      );
      return { field, value };
    }

    throw new AppError('validation_failed', `Unsupported set_field target "${field}"`);
  }

  private async resolveNotificationRecipients(
    ticketTeamId: string | null,
    ticketAssigneeId: string | null,
    params: {
      target: 'assignee' | 'team_leads' | 'managers' | 'user';
      user_id?: string;
      team_id?: string;
    },
  ): Promise<string[]> {
    const ids = new Set<string>();

    if (params.target === 'user' && params.user_id) {
      ids.add(params.user_id);
    } else if (params.target === 'assignee' && ticketAssigneeId) {
      ids.add(ticketAssigneeId);
    } else if (params.target === 'team_leads') {
      const teamId = params.team_id ?? ticketTeamId;
      if (teamId) {
        const members = await this.teamRepo.listMembers(teamId);
        for (const member of members) {
          if (member.role === 'lead') {
            ids.add(member.userId);
          }
        }
      }
    } else if (params.target === 'managers') {
      const [managers, admins] = await Promise.all([
        this.userRepo.list({ role: 'manager', status: 'active', page: 1, limit: 100 }),
        this.userRepo.list({ role: 'admin', status: 'active', page: 1, limit: 100 }),
      ]);
      for (const u of [...managers.items, ...admins.items]) {
        ids.add(u.id);
      }
    }

    return Array.from(ids);
  }

  private async requireTicket(ticketId: string) {
    const ticket = await this.ticketRepo.findById(ticketId);
    if (!ticket) {
      throw new AppError('ticket_not_found', 'Ticket not found');
    }
    return ticket;
  }
}
