import {
  PLATFORM_INSIGHTS,
  type PlatformInsightsRepository,
} from '../domain/platform-insights.repository';
import { Inject, Injectable } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import type { BillingInterval, EntitlementValue, WorkspaceStatus } from '@kconnect/shared';
import { AppError } from '../../../common/errors/app-error.util';
import { DOMAIN_EVENTS } from '../../../common/events/domain-events.constants';
import { MAIL_PORT, type MailPort } from '../../../common/mail/mail.port';
import { PlatformScope } from '../../../common/tenancy/platform-scope.util';
import {
  INVOICING_REPOSITORY,
  type InvoicingRepository,
  BILLING_CATALOG_REPOSITORY,
  USAGE_BUCKET_REPOSITORY,
  EntitlementService,
  SubscriptionBillingService,
  RESTRICTED_PLAN_CODE,
  type BillingCatalogRepository,
  type UsageBucketRepository,
  validateEntitlementValueForType,
} from '../../billing';
import { USER_REPOSITORY, type UserRepository } from '../../users';
import {
  WORKSPACE_REPOSITORY,
  type WorkspaceEntity,
  type WorkspaceRepository,
} from '../../workspaces';
import {
  PLATFORM_REPOSITORY,
  type AdminActor,
  type PlatformRepository,
} from '../domain/platform.repository';

type StatusAction = 'suspend' | 'unsuspend' | 'schedule_deletion' | 'cancel_deletion';
type Reason = { reason: string };
const DAY_MS = 86400000;

function summary(ws: WorkspaceEntity) {
  return {
    id: ws.id,
    name: ws.name,
    slug: ws.slug,
    status: ws.status,
    owner_user_id: ws.ownerUserId,
    plan_id: ws.planId,
    subscription_id: ws.subscriptionId,
    created_at: ws.createdAt,
    suspended_at: ws.suspendedAt,
    deleted_at: ws.deletedAt,
    purge_after: ws.purgeAfter,
    last_login_at: ws.lastLoginAt,
    archived_at: ws.archivedAt,
  };
}

function futureDate(value: string) {
  const date = new Date(value);
  if (date.getTime() <= Date.now())
    throw new AppError('validation_failed', 'Expiry must be in the future');
  return date;
}

@Injectable()
export class AdminWorkspacesService {
  constructor(
    @Inject(PLATFORM_INSIGHTS) private readonly insights: PlatformInsightsRepository,
    @Inject(INVOICING_REPOSITORY) private readonly invoices: InvoicingRepository,
    @Inject(PLATFORM_REPOSITORY) private readonly audit: PlatformRepository,
    @Inject(WORKSPACE_REPOSITORY) private readonly workspaces: WorkspaceRepository,
    @Inject(BILLING_CATALOG_REPOSITORY) private readonly catalog: BillingCatalogRepository,
    @Inject(USAGE_BUCKET_REPOSITORY) private readonly buckets: UsageBucketRepository,
    @Inject(USER_REPOSITORY) private readonly users: UserRepository,
    @Inject(MAIL_PORT) private readonly mail: MailPort,
    private readonly entitlements: EntitlementService,
    private readonly billing: SubscriptionBillingService,
    private readonly events: EventEmitter2,
  ) {}

  private async requireWorkspace(id: string, allowDeleted = false) {
    const ws = await this.workspaces.findWorkspaceById(id);
    if (!ws || (!allowDeleted && ws.status === 'deleted'))
      throw new AppError('workspace_not_found', 'Workspace not found');
    return ws;
  }

  private async subscription(workspaceId: string) {
    await this.entitlements.ensureFreeSubscriptionForWorkspace(workspaceId);
    const sub = await this.catalog.findSubscriptionByWorkspaceId(workspaceId);
    if (!sub) throw new AppError('not_found', 'Subscription not found');
    return sub;
  }

  list(
    actor: AdminActor,
    input: {
      page: number;
      limit: number;
      q?: string;
      status?: WorkspaceStatus;
      plan_code?: string;
    },
  ) {
    return PlatformScope.run(
      {
        actorRole: actor.role,
        actorUserId: actor.id,
        reason: 'List workspace usage and subscriptions',
      },
      async () => {
        const owner = input.q?.includes('@') ? await this.users.findByEmail(input.q) : null;
        const plans = await this.catalog.listPlans();
        const byCode = new Map(plans.map((plan) => [plan.code, plan]));
        const plan = input.plan_code ? byCode.get(input.plan_code) : null;
        if (input.plan_code && !plan)
          return { items: [], total: 0, page: input.page, limit: input.limit };
        const ids = plan
          ? (await this.catalog.listSubscriptions({ planId: plan.id })).map((s) => s.workspaceId)
          : undefined;
        const page = await this.workspaces.listWorkspaces({ ...input, ownerId: owner?.id, ids });
        const workspaceIds = page.items.map((ws) => ws.id);
        const [owners, subscriptions, usage] = await Promise.all([
          this.users.findByIds(page.items.map((ws) => ws.ownerUserId)),
          this.catalog.listSubscriptions({ workspaceIds }),
          this.insights.workspaceUsage(workspaceIds, new Date()),
        ]);
        const byWorkspace = new Map(subscriptions.map((sub) => [sub.workspaceId, sub]));
        const emails = new Map(owners.map((user) => [user.id, user.email]));
        const items = page.items.map((ws) => {
          const sub = byWorkspace.get(ws.id);
          const planId = sub?.planId ?? ws.planId;
          return {
            ...summary(ws),
            plan_id: planId,
            subscription_id: sub?.id ?? ws.subscriptionId,
            plan_code: plans.find((p) => p.id === planId)?.code ?? null,
            owner_email: emails.get(ws.ownerUserId) ?? null,
            usage_percent: usage.get(ws.id) ?? 0,
          };
        });
        return { items, total: page.total, page: input.page, limit: input.limit };
      },
    );
  }

  detail(actor: AdminActor, workspaceId: string) {
    return PlatformScope.run(
      {
        reason: 'Inspect workspace details',
        actorRole: actor.role,
        actorUserId: actor.id,
        workspaceIds: [workspaceId],
      },
      async () => {
        const ws = await this.requireWorkspace(workspaceId, true);
        const [members, usage, sub, activity, invoices, platformAudit] = await Promise.all([
          this.workspaces.listMembersByWorkspace(workspaceId),
          this.entitlements.usage(workspaceId),
          this.catalog.findSubscriptionByWorkspaceId(workspaceId),
          actor.role === 'finance' ? null : this.insights.workspaceActivity(workspaceId),
          actor.role === 'support' ? [] : this.invoices.listInvoicesByWorkspace(workspaceId, 20),
          this.audit.audit({
            workspace_id: workspaceId,
            limit: 20,
            ...(actor.role === 'super_admin' ? {} : { actor_user_id: actor.id }),
          }),
        ]);
        const people = await this.users.findByIds(members.map((m) => m.userId));
        const byId = new Map(people.map((person) => [person.id, person]));
        return {
          workspace: {
            ...summary(ws),
            plan_id: sub?.planId ?? ws.planId,
            subscription_id: sub?.id ?? ws.subscriptionId,
            suspended_reason: ws.suspendedReason,
          },
          members: members.map((m) => ({
            user_id: m.userId,
            role: m.role,
            status: m.status,
            email: byId.get(m.userId)?.email ?? null,
            name: byId.get(m.userId)?.fullName ?? null,
          })),
          subscription: sub
            ? {
                interval: sub.interval,
                trial_ends_at: sub.trialEndsAt,
                overrides: sub.entitlementOverrides,
                override_expires_at: sub.overrideExpiresAt,
              }
            : null,
          invoices: invoices.map((i) => ({
            id: i.id,
            number: i.number,
            status: i.status,
            total: i.total,
            created_at: i.createdAt,
          })),
          channels: activity?.channels ?? [],
          teams: activity?.teams ?? [],
          tenant_audit: activity?.audit ?? [],
          platform_audit: platformAudit.map((row) => ({
            action: row.action,
            created_at: row.created_at,
          })),
          usage,
        };
      },
    );
  }

  private changed(workspaceId: string, reason: string) {
    this.entitlements.invalidateCache(workspaceId);
    return this.events.emitAsync(DOMAIN_EVENTS.ENTITLEMENTS_CHANGED, { workspaceId, reason });
  }

  changeStatus(
    actor: AdminActor,
    workspaceId: string,
    action: StatusAction,
    reason: string,
    confirmSlug?: string,
  ) {
    return this.audit.execute(
      {
        actor,
        action: 'workspaces.' + action,
        targetId: workspaceId,
        reason,
        input: { confirm_slug: confirmSlug },
      },
      async () => {
        const ws = await this.requireWorkspace(workspaceId, action === 'cancel_deletion');
        if ((action === 'schedule_deletion' || action === 'suspend') && confirmSlug !== ws.slug)
          throw new AppError('validation_failed', 'Type the workspace slug to confirm');
        const sub = await this.catalog.findSubscriptionByWorkspaceId(workspaceId);
        const now = new Date();
        const restored = sub?.status ?? 'active';
        const patch: Parameters<WorkspaceRepository['updateWorkspace']>[1] = {};
        switch (action) {
          case 'suspend':
            if (ws.status === 'suspended')
              throw new AppError('version_conflict', 'Workspace is already suspended');
            patch.status = 'suspended';
            patch.suspendedAt = now;
            patch.suspendedReason = reason;
            break;
          case 'unsuspend':
            if (ws.status !== 'suspended' || restored === 'suspended')
              throw new AppError('version_conflict', 'Workspace cannot be restored');
            patch.status = restored;
            patch.suspendedAt = null;
            patch.suspendedReason = null;
            if (ws.archivedAt) {
              patch.archivedAt = null;
              patch.inactivityWarningAt = null;
              patch.inactivityReminderAt = null;
              patch.inactivityResetAt = now;
            }
            break;
          case 'schedule_deletion':
            patch.status = 'deleted';
            patch.deletedAt = now;
            patch.purgeAfter = new Date(now.getTime() + 30 * DAY_MS);
            break;
          case 'cancel_deletion':
            if (
              ws.status !== 'deleted' ||
              ws.purgeStartedAt ||
              !ws.purgeAfter ||
              ws.purgeAfter <= now
            )
              throw new AppError('version_conflict', 'No pending deletion to cancel');
            patch.status = ws.suspendedAt ? 'suspended' : restored;
            patch.deletedAt = null;
            patch.purgeAfter = null;
            break;
        }
        const updated = await this.workspaces.updateWorkspace(workspaceId, patch);
        if (!updated) throw new AppError('workspace_not_found', 'Workspace not found');
        return {
          workspaceId,
          before: summary(ws),
          after: summary(updated),
          onCommit: async () => {
            await this.changed(workspaceId, action);
            const owner = await this.users.findById(ws.ownerUserId);
            if (owner)
              await this.mail.send({
                to: owner.email,
                subject: 'KConnect workspace status changed',
                text: ws.name + ' is now ' + updated.status + '. ' + reason,
              });
          },
        };
      },
    );
  }

  changeOwner(
    actor: AdminActor,
    workspaceId: string,
    input: Reason & { target_user_id: string; confirm_slug: string },
  ) {
    return this.audit.execute(
      {
        actor,
        action: 'workspaces.change_owner',
        targetId: workspaceId,
        input,
        reason: input.reason,
      },
      async () => {
        const ws = await this.requireWorkspace(workspaceId);
        if (input.confirm_slug !== ws.slug)
          throw new AppError('validation_failed', 'Type the workspace slug to confirm');
        const user = await this.users.findById(input.target_user_id);
        if (!user || user.status !== 'active' || ws.ownerUserId === user.id)
          throw new AppError('validation_failed', 'Choose another active user');
        const { workspace } = await this.workspaces.transferOwnership(
          workspaceId,
          ws.ownerUserId,
          user.id,
        );
        return { workspaceId, before: summary(ws), after: summary(workspace) };
      },
    );
  }

  extendTrial(actor: AdminActor, workspaceId: string, input: Reason & { days: number }) {
    return this.audit.execute(
      {
        actor,
        action: 'workspaces.extend_trial',
        targetId: workspaceId,
        input,
        reason: input.reason,
      },
      async () => {
        await this.requireWorkspace(workspaceId);
        const sub = await this.subscription(workspaceId);
        if (sub.status !== 'trialing' || !sub.trialEndsAt)
          throw new AppError('version_conflict', 'No current trial');
        const end = new Date(Math.max(Date.now(), sub.trialEndsAt.getTime()) + input.days * DAY_MS);
        await this.catalog.updateSubscription(sub.id, { trialEndsAt: end, currentPeriodEnd: end });
        return {
          workspaceId,
          before: { trial_ends_at: sub.trialEndsAt },
          after: { trial_ends_at: end },
          onCommit: () => this.changed(workspaceId, 'trial_extended'),
        };
      },
    );
  }

  changePlan(
    actor: AdminActor,
    workspaceId: string,
    input: Reason & { plan_code: string; interval: BillingInterval; invoice: boolean },
  ) {
    return this.audit.execute(
      {
        actor,
        action: 'workspaces.change_plan',
        targetId: workspaceId,
        input,
        reason: input.reason,
      },
      async () => {
        const ws = await this.requireWorkspace(workspaceId);
        if (ws.status === 'suspended')
          throw new AppError('version_conflict', 'Restore the workspace first');
        const sub = await this.subscription(workspaceId);
        const plan = await this.catalog.findPlanByCode(input.plan_code);
        if (!plan || plan.status !== 'active' || plan.code === RESTRICTED_PLAN_CODE)
          throw new AppError('validation_failed', 'Select an active customer plan');
        const before = { plan_id: sub.planId, version: sub.planVersion, interval: sub.interval };
        if (input.invoice) {
          const { invoice } = await this.billing.checkout(
            workspaceId,
            { plan_code: plan.code, interval: input.interval },
            actor.id,
          );
          return {
            workspaceId,
            before,
            after: { invoice_id: invoice.id, status: invoice.status, requested_plan_id: plan.id },
          };
        }
        await this.billing.assignPlanForWorkspace(
          sub,
          plan,
          input.interval,
          actor.id,
          input.reason,
        );
        return {
          workspaceId,
          before,
          after: {
            plan_id: plan.id,
            version: plan.planVersion,
            interval: plan.isDefaultPlan ? 'month' : input.interval,
          },
          onCommit: () => this.changed(workspaceId, 'plan_migrated'),
        };
      },
    );
  }

  grant(
    actor: AdminActor,
    workspaceId: string,
    input: Reason & { bucket_key: string; amount: number; expires_at: string },
  ) {
    return this.audit.execute(
      { actor, action: 'workspaces.grant', targetId: workspaceId, input, reason: input.reason },
      async () => {
        await this.requireWorkspace(workspaceId);
        const sub = await this.subscription(workspaceId);
        const features = await this.catalog.listFeatures();
        if (!features.some((f) => f.type === 'meter' && f.bucketKey === input.bucket_key))
          throw new AppError('validation_failed', 'Unknown bucket');
        const bucket = await this.buckets.createGrantBucket({
          workspaceId,
          source: 'grant',
          sourceRef: actor.id,
          bucketKey: input.bucket_key,
          granted: input.amount,
          expiresAt: futureDate(input.expires_at),
        });
        const after = {
          bucket_id: bucket.id,
          granted: bucket.granted,
          bucket_key: bucket.bucketKey,
          expires_at: bucket.expiresAt,
        };
        await this.catalog.recordSubscriptionEvent({
          workspaceId,
          subscriptionId: sub.id,
          type: 'bucket_granted',
          reason: input.reason,
          actorUserId: actor.id,
          metadata: after,
        });
        return {
          workspaceId,
          before: null,
          after,
          onCommit: () => this.changed(workspaceId, 'bucket_granted'),
        };
      },
    );
  }

  overrides(
    actor: AdminActor,
    workspaceId: string,
    input: Reason & { values: Record<string, EntitlementValue>; expires_at?: string | null },
  ) {
    return this.audit.execute(
      { actor, action: 'workspaces.overrides', targetId: workspaceId, input, reason: input.reason },
      async () => {
        await this.requireWorkspace(workspaceId);
        const sub = await this.subscription(workspaceId);
        const features = await this.catalog.listFeatures();
        for (const [key, value] of Object.entries(input.values)) {
          const feature = features.find((f) => f.key === key);
          if (
            !feature ||
            validateEntitlementValueForType(feature.type, value, feature.allowedValues)
          )
            throw new AppError('validation_failed', 'Invalid override for ' + key);
        }
        const clear = Object.keys(input.values).length === 0;
        const expiresAt = !clear && input.expires_at ? futureDate(input.expires_at) : null;
        await this.catalog.updateSubscription(sub.id, {
          entitlementOverrides: input.values,
          overrideExpiresAt: expiresAt,
        });
        const before = { values: sub.entitlementOverrides, expires_at: sub.overrideExpiresAt };
        const after = { values: input.values, expires_at: expiresAt };
        const type = clear ? 'override_cleared' : 'override_set';
        await this.catalog.recordSubscriptionEvent({
          workspaceId,
          subscriptionId: sub.id,
          type,
          actorUserId: actor.id,
          reason: input.reason,
          metadata: after,
        });
        return { workspaceId, before, after, onCommit: () => this.changed(workspaceId, type) };
      },
    );
  }
}
