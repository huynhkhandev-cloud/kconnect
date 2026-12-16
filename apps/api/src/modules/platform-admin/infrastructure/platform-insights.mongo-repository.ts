import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import type { PlatformLocation } from '@kconnect/shared';
import { Schema, Types, type PipelineStage, type Model } from 'mongoose';
import { getCalendarMonthPeriod } from '../../billing';
import type {
  PlatformInsightsRepository,
  PlatformSnapshot,
  WorkspaceActivity,
} from '../domain/platform-insights.repository';

// Aggregation-only projections. Collection ownership and indexes stay with the source modules.
export const insightModels = [
  'workspaces',
  'usage_buckets',
  'subscription_events',
  'invoices',
  'payment_transactions',
  'domain_event_outbox',
  'job_locks',
  'tickets',
  'contacts',
  'channels',
  'teams',
  'audit_logs',
].map((collection) => ({
  name: 'Insights:' + collection,
  schema: new Schema(
    {},
    { collection, autoCreate: false, autoIndex: false, strict: 'throw', versionKey: false },
  ),
}));

type Source = Pick<Model<unknown>, 'aggregate'>;
type Balance = PlatformSnapshot['overdue'];
type WorkspaceTotals = {
  _id: { plan: string; status: string };
  total: number;
  annual: number;
  week: number;
  month: number;
};
const day = 86400000;
function currentBuckets(now: Date): PipelineStage[] {
  return [
    {
      $match: {
        $and: [
          { $or: [{ expires_at: null }, { expires_at: { $gt: now } }] },
          { $or: [{ period_start: null }, { period_start: { $lte: now } }] },
          { $or: [{ period_end: null }, { period_end: { $gt: now } }] },
        ],
      },
    },
    // Upgrades replace an overlapping plan bucket. Every grant remains additive.
    { $sort: { period_start: -1, _id: -1 } },
    {
      $group: {
        _id: {
          workspace: '$workspace_id',
          bucket: '$bucket_key',
          grant: { $cond: [{ $eq: ['$source', 'plan'] }, null, '$_id'] },
        },
        used: { $first: '$used' },
        granted: { $first: '$granted' },
      },
    },
    {
      $group: {
        _id: { workspace: '$_id.workspace', bucket: '$_id.bucket' },
        used: { $sum: '$used' },
        granted: { $sum: '$granted' },
      },
    },
  ];
}

@Injectable()
export class PlatformInsightsMongoRepository implements PlatformInsightsRepository {
  constructor(
    @InjectModel('Insights:workspaces') private readonly workspaces: Source,
    @InjectModel('Insights:usage_buckets') private readonly buckets: Source,
    @InjectModel('Insights:subscription_events') private readonly events: Source,
    @InjectModel('Insights:invoices') private readonly invoices: Source,
    @InjectModel('Insights:payment_transactions') private readonly transfers: Source,
    @InjectModel('Insights:domain_event_outbox') private readonly queue: Source,
    @InjectModel('Insights:job_locks') private readonly locks: Source,
    @InjectModel('Insights:tickets') private readonly tickets: Source,
    @InjectModel('Insights:contacts') private readonly contacts: Source,
    @InjectModel('Insights:channels') private readonly channels: Source,
    @InjectModel('Insights:teams') private readonly teams: Source,
    @InjectModel('Insights:audit_logs') private readonly audit: Source,
  ) {}

  async workspaceUsage(ids: string[], now: Date) {
    const rows = await this.buckets
      .aggregate<{ _id: Types.ObjectId; percent: number }>([
        { $match: { workspace_id: { $in: ids.map((id) => new Types.ObjectId(id)) } } },
        ...currentBuckets(now),
        { $match: { granted: { $gt: 0 } } },
        {
          $group: {
            _id: '$_id.workspace',
            percent: { $max: { $multiply: [100, { $divide: ['$used', '$granted'] }] } },
          },
        },
      ])
      .exec();
    return new Map(rows.map((row) => [row._id.toHexString(), Math.round(row.percent)]));
  }

  async workspaceActivity(id: string): Promise<WorkspaceActivity> {
    const workspace_id = new Types.ObjectId(id);
    const active = { $match: { workspace_id, deleted_at: null } };
    const [channels, teams, audit] = await Promise.all([
      this.channels
        .aggregate<WorkspaceActivity['channels'][number]>([
          active,
          { $project: { _id: 0, name: 1, type: 1, is_active: 1 } },
          { $sort: { name: 1 } },
        ])
        .exec(),
      this.teams
        .aggregate<WorkspaceActivity['teams'][number]>([
          active,
          { $project: { _id: 0, name: 1, is_active: 1 } },
          { $sort: { name: 1 } },
        ])
        .exec(),
      this.audit
        .aggregate<WorkspaceActivity['audit'][number]>([
          { $match: { workspace_id } },
          { $sort: { created_at: -1 } },
          { $limit: 20 },
          { $project: { _id: 0, action: 1, created_at: 1 } },
        ])
        .exec(),
    ]);
    return { channels, teams, audit };
  }

  private async totals(now: Date) {
    const signups = (days: number) => ({
      $sum: { $cond: [{ $gte: ['$created_at', new Date(now.getTime() - days * day)] }, 1, 0] },
    });
    const rows = await this.workspaces
      .aggregate<WorkspaceTotals>([
        { $match: { status: { $ne: 'deleted' } } },
        {
          $lookup: {
            from: 'subscriptions',
            localField: '_id',
            foreignField: 'workspace_id',
            as: 'sub',
          },
        },
        { $set: { sub: { $first: '$sub' } } },
        { $set: { current_plan: { $ifNull: ['$sub.plan_id', '$plan_id'] } } },
        { $lookup: { from: 'plans', localField: 'current_plan', foreignField: '_id', as: 'plan' } },
        {
          $lookup: {
            from: 'plan_prices',
            localField: 'sub.price_id',
            foreignField: '_id',
            as: 'price',
          },
        },
        { $set: { plan: { $first: '$plan' }, price: { $first: '$price' } } },
        {
          $group: {
            _id: { plan: { $ifNull: ['$plan.code', 'free'] }, status: '$status' },
            total: { $sum: 1 },
            week: signups(7),
            month: signups(30),
            annual: {
              $sum: {
                $cond: [
                  { $and: [{ $eq: ['$status', 'active'] }, { $eq: ['$sub.status', 'active'] }] },
                  {
                    $multiply: [
                      '$price.amount',
                      { $cond: [{ $eq: ['$sub.interval', 'year'] }, 1, 12] },
                    ],
                  },
                  0,
                ],
              },
            },
          },
        },
        { $sort: { '_id.plan': 1, '_id.status': 1 } },
      ])
      .exec();
    const byPlan = new Map<string, number>();
    const byStatus = new Map<string, number>();
    let total = 0,
      week = 0,
      month = 0,
      annual = 0;
    for (const row of rows) {
      byPlan.set(row._id.plan, (byPlan.get(row._id.plan) ?? 0) + row.total);
      byStatus.set(row._id.status, (byStatus.get(row._id.status) ?? 0) + row.total);
      week += row.week;
      month += row.month;
      total += row.total;
      annual += row.annual;
    }
    return {
      total_workspaces: total,
      by_plan: Object.fromEntries(byPlan),
      by_status: Object.fromEntries(byStatus),
      signups_7d: week,
      signups_30d: month,
      mrr: Math.round(annual / 12),
      arr: annual,
    };
  }

  private async conversions(now: Date) {
    const { periodStart } = getCalendarMonthPeriod(now);
    const [result] = await this.events
      .aggregate<{ free: number; converted: number; churn: number }>([
        {
          $match: {
            $or: [
              { 'metadata.source': 'signup_free', type: 'activated' },
              { type: 'upgraded', 'metadata.invoice_id': { $ne: null } },
              { type: 'cancelled', created_at: { $gte: periodStart, $lte: now } },
            ],
          },
        },
        { $group: { _id: '$workspace_id', types: { $addToSet: '$type' } } },
        {
          $group: {
            _id: null,
            free: { $sum: { $cond: [{ $in: ['activated', '$types'] }, 1, 0] } },
            converted: {
              $sum: { $cond: [{ $setIsSubset: [['activated', 'upgraded'], '$types'] }, 1, 0] },
            },
            churn: { $sum: { $cond: [{ $in: ['cancelled', '$types'] }, 1, 0] } },
          },
        },
      ])
      .exec();
    const { free = 0, converted = 0, churn = 0 } = result ?? {};
    return {
      free_signups: free,
      converted,
      conversion_rate: free ? converted / free : 0,
      churn_month: churn,
    };
  }

  private async usage(now: Date) {
    const [result] = await this.buckets
      .aggregate<{ top: PlatformSnapshot['top_usage']; exhausted: Array<{ count: number }> }>([
        ...currentBuckets(now),
        { $match: { used: { $gt: 0 } } },
        {
          $lookup: {
            from: 'workspaces',
            localField: '_id.workspace',
            foreignField: '_id',
            as: 'workspace',
          },
        },
        { $unwind: '$workspace' },
        { $match: { 'workspace.status': { $ne: 'deleted' } } },
        {
          $facet: {
            top: [
              { $sort: { used: -1, _id: 1 } },
              { $limit: 10 },
              {
                $project: {
                  _id: 0,
                  workspace_id: { $toString: '$_id.workspace' },
                  slug: '$workspace.slug',
                  bucket_key: '$_id.bucket',
                  used: 1,
                  granted: 1,
                },
              },
            ],
            exhausted: [
              { $match: { $expr: { $gte: ['$used', '$granted'] } } },
              { $count: 'count' },
            ],
          },
        },
      ])
      .exec();
    return { top_usage: result?.top ?? [], quota_exhaustions: result?.exhausted[0]?.count ?? 0 };
  }

  async snapshot(now: Date): Promise<PlatformSnapshot> {
    const [totals, conversions, usage, [overdue], [unmatched], [running], queue] =
      await Promise.all([
        this.totals(now),
        this.conversions(now),
        this.usage(now),
        this.invoices
          .aggregate<Balance>([
            { $match: { status: 'open', due_at: { $lt: now }, amount_remaining: { $gt: 0 } } },
            { $group: { _id: null, count: { $sum: 1 }, amount: { $sum: '$amount_remaining' } } },
            { $unset: '_id' },
          ])
          .exec(),
        this.transfers
          .aggregate<Balance>([
            { $match: { status: 'unmatched' } },
            { $group: { _id: null, count: { $sum: 1 }, amount: { $sum: '$transfer_amount' } } },
            { $unset: '_id' },
          ])
          .exec(),
        this.locks
          .aggregate<{ count: number }>([
            { $match: { locked_until: { $gt: now } } },
            { $count: 'count' },
          ])
          .exec(),
        this.queue
          .aggregate<{ _id: string; count: number }>([
            { $match: { status: { $in: ['failed', 'pending'] } } },
            { $group: { _id: '$status', count: { $sum: 1 } } },
          ])
          .exec(),
      ]);
    return {
      generated_at: now.toISOString(),
      ...totals,
      ...conversions,
      ...usage,
      overdue: overdue ?? { count: 0, amount: 0 },
      unmatched: unmatched ?? { count: 0, amount: 0 },
      jobs: {
        running: running?.count ?? 0,
        pending: queue.find((row) => row._id === 'pending')?.count ?? 0,
        failed: queue.find((row) => row._id === 'failed')?.count ?? 0,
      },
    };
  }

  async locate(query: string, billingOnly: boolean) {
    const code = query.toUpperCase();
    const lookup = (
      model: Source,
      resource: PlatformLocation['resource'],
      filter: Record<string, unknown>,
      status: unknown = '$status',
    ) =>
      model
        .aggregate<PlatformLocation>([
          { $match: { ...filter, workspace_id: { $type: 'objectId' } } },
          { $limit: 100 },
          {
            $project: {
              _id: 0,
              resource: { $literal: resource },
              resource_id: { $toString: '$_id' },
              workspace_id: { $toString: '$workspace_id' },
              status,
            },
          },
        ])
        .exec();
    const searches = [
      lookup(this.invoices, 'invoice', { $or: [{ number: code }, { payment_code: code }] }),
      lookup(this.transfers, 'payment', { $or: [{ code }, { reference_code: code }] }),
    ];
    if (!billingOnly) {
      if (/^KC-\d+$/.test(code))
        searches.push(lookup(this.tickets, 'ticket', { code, deleted_at: null }));
      if (query.includes('@'))
        searches.push(
          lookup(
            this.contacts,
            'contact',
            { email: query.toLowerCase(), deleted_at: null },
            { $cond: ['$is_blocked', 'blocked', 'active'] },
          ),
        );
      searches.push(
        lookup(
          this.channels,
          'channel',
          { public_token: query, deleted_at: null },
          { $cond: ['$is_active', 'active', 'inactive'] },
        ),
      );
    }
    return (await Promise.all(searches)).flat().slice(0, 100);
  }
}
