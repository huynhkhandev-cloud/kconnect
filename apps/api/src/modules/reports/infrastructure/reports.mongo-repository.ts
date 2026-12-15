/* eslint-disable no-restricted-syntax -- legacy reporting aggregations; tracked for S6.3 tenant-scoped refactor */
import { Injectable } from '@nestjs/common';
import { InjectConnection } from '@nestjs/mongoose';
import type {
  ChannelType,
  ReportAgentsResponse,
  ReportCsatResponse,
  ReportOverviewResponse,
  ReportResponseTimesResponse,
  ReportSlaResponse,
  TicketPriority,
  TicketStatus,
} from '@kconnect/shared';
import type { Document } from 'mongodb';
import { Types, type Connection } from 'mongoose';
import {
  computeAttainmentPct,
  computeAverage,
  computePercentile,
  roundDecimal,
} from '../domain/report-stats.util';
import type { ReportFilter, ReportsRepository } from '../domain/reports.repository';

interface CountBucket {
  _id: string | Types.ObjectId | null;
  count: number;
}

interface SlaFacetRow {
  _id: string | Types.ObjectId | null;
  tracked: number;
  met: number;
  ok: number;
  at_risk: number;
  breached: number;
}

interface TeamNameDoc {
  _id: Types.ObjectId;
  name: string;
}

interface UserSummaryDoc {
  _id: Types.ObjectId;
  full_name: string;
  email: string;
}

interface TicketCodeDoc {
  _id: Types.ObjectId;
  code: string;
}

@Injectable()
export class ReportsMongoRepository implements ReportsRepository {
  constructor(@InjectConnection() private readonly connection: Connection) {}

  private async getDb() {
    if (!this.connection.db) {
      await this.connection.asPromise();
    }
    const db = this.connection.db;
    if (!db) {
      throw new Error('MongoDB connection is not initialized');
    }
    return db;
  }

  private buildTicketScope(filter: ReportFilter): Record<string, unknown> {
    const scope: Record<string, unknown> = { deleted_at: null };
    if (filter.teamId) {
      scope.team_id = new Types.ObjectId(filter.teamId);
    }
    if (filter.channelId) {
      scope.channel_id = new Types.ObjectId(filter.channelId);
    }
    return scope;
  }

  private async lookupTeamNames(teamIds: readonly Types.ObjectId[]): Promise<Map<string, string>> {
    if (teamIds.length === 0) return new Map();
    const db = await this.getDb();
    const teams = await db
      .collection<TeamNameDoc>('teams')
      .find({ _id: { $in: [...teamIds] } }, { projection: { _id: 1, name: 1 } })
      .toArray();
    return new Map(teams.map((t) => [t._id.toHexString(), t.name]));
  }

  private async lookupUsers(
    userIds: readonly Types.ObjectId[],
  ): Promise<Map<string, { fullName: string; email: string }>> {
    if (userIds.length === 0) return new Map();
    const db = await this.getDb();
    const users = await db
      .collection<UserSummaryDoc>('users')
      .find({ _id: { $in: [...userIds] } }, { projection: { _id: 1, full_name: 1, email: 1 } })
      .toArray();
    return new Map(
      users.map((u) => [u._id.toHexString(), { fullName: u.full_name, email: u.email }]),
    );
  }

  async getOverview(filter: ReportFilter): Promise<ReportOverviewResponse> {
    const tickets = (await this.getDb()).collection('tickets');
    const scope = this.buildTicketScope(filter);
    const createdMatch = { ...scope, created_at: { $gte: filter.from, $lte: filter.to } };
    const resolvedMatch = { ...scope, resolved_at: { $gte: filter.from, $lte: filter.to } };
    const closedMatch = { ...scope, closed_at: { $gte: filter.from, $lte: filter.to } };
    const openBacklogMatch = {
      ...scope,
      status: { $in: ['new', 'open', 'pending'] },
      created_at: { $lte: filter.to },
    };

    const [createdFacets, resolvedPerDay, closedCount, openBacklog] = await Promise.all([
      tickets
        .aggregate<{
          total: Array<{ count: number }>;
          byStatus: CountBucket[];
          byPriority: CountBucket[];
          byChannel: CountBucket[];
          byTeam: CountBucket[];
          createdPerDay: CountBucket[];
        }>([
          { $match: createdMatch },
          {
            $facet: {
              total: [{ $count: 'count' }],
              byStatus: [{ $group: { _id: '$status', count: { $sum: 1 } } }],
              byPriority: [{ $group: { _id: '$priority', count: { $sum: 1 } } }],
              byChannel: [{ $group: { _id: '$channel_type', count: { $sum: 1 } } }],
              byTeam: [{ $group: { _id: '$team_id', count: { $sum: 1 } } }],
              createdPerDay: [
                {
                  $group: {
                    _id: {
                      $dateToString: { format: '%Y-%m-%d', date: '$created_at', timezone: 'UTC' },
                    },
                    count: { $sum: 1 },
                  },
                },
                { $sort: { _id: 1 } },
              ],
            },
          },
        ])
        .toArray(),
      tickets
        .aggregate<CountBucket>([
          { $match: resolvedMatch },
          {
            $group: {
              _id: {
                $dateToString: { format: '%Y-%m-%d', date: '$resolved_at', timezone: 'UTC' },
              },
              count: { $sum: 1 },
            },
          },
          { $sort: { _id: 1 } },
        ])
        .toArray(),
      tickets.countDocuments(closedMatch),
      tickets.countDocuments(openBacklogMatch),
    ]);

    const facet = createdFacets[0];
    const createdTotal = facet?.total[0]?.count ?? 0;
    const resolvedTotal = resolvedPerDay.reduce((sum, row) => sum + row.count, 0);

    const teamObjectIds = (facet?.byTeam ?? [])
      .map((row) => row._id)
      .filter((id): id is Types.ObjectId => id instanceof Types.ObjectId);
    const teamNames = await this.lookupTeamNames(teamObjectIds);

    const dayMap = new Map<string, { created: number; resolved: number }>();
    for (const row of facet?.createdPerDay ?? []) {
      const date = String(row._id);
      dayMap.set(date, { created: row.count, resolved: 0 });
    }
    for (const row of resolvedPerDay) {
      const date = String(row._id);
      const existing = dayMap.get(date) ?? { created: 0, resolved: 0 };
      existing.resolved = row.count;
      dayMap.set(date, existing);
    }

    const perDay = [...dayMap.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([date, counts]) => ({
        date,
        created: counts.created,
        resolved: counts.resolved,
      }));

    return {
      range: { from: filter.from.toISOString(), to: filter.to.toISOString() },
      totals: {
        created: createdTotal,
        resolved: resolvedTotal,
        closed: closedCount,
        open_backlog: openBacklog,
      },
      by_status: (facet?.byStatus ?? [])
        .map((row) => ({ status: String(row._id) as TicketStatus, count: row.count }))
        .sort((a, b) => b.count - a.count),
      by_priority: (facet?.byPriority ?? [])
        .map((row) => ({ priority: String(row._id) as TicketPriority, count: row.count }))
        .sort((a, b) => b.count - a.count),
      by_channel: (facet?.byChannel ?? [])
        .map((row) => ({ channel_type: String(row._id) as ChannelType, count: row.count }))
        .sort((a, b) => b.count - a.count),
      by_team: (facet?.byTeam ?? [])
        .map((row) => {
          const teamId = row._id instanceof Types.ObjectId ? row._id.toHexString() : null;
          return {
            team_id: teamId,
            team_name: teamId ? (teamNames.get(teamId) ?? 'Unknown team') : 'Unassigned',
            count: row.count,
          };
        })
        .sort((a, b) => b.count - a.count),
      per_day: perDay,
    };
  }

  async getResponseTimes(filter: ReportFilter): Promise<ReportResponseTimesResponse> {
    const tickets = (await this.getDb()).collection('tickets');
    const scope = this.buildTicketScope(filter);
    const createdMatch = { ...scope, created_at: { $gte: filter.from, $lte: filter.to } };

    const docs = await tickets
      .find<{
        created_at: Date;
        first_response_at: Date | null;
        resolved_at: Date | null;
      }>(createdMatch, {
        projection: { _id: 0, created_at: 1, first_response_at: 1, resolved_at: 1 },
      })
      .toArray();

    const firstResponseMs: number[] = [];
    const resolutionMs: number[] = [];
    const perDayBuckets = new Map<
      string,
      { firstResponse: number[]; resolution: number[]; samples: number }
    >();

    for (const doc of docs) {
      const createdMs = doc.created_at.getTime();
      const day = doc.created_at.toISOString().slice(0, 10);
      let bucket = perDayBuckets.get(day);
      let hasSample = false;

      if (doc.first_response_at instanceof Date) {
        const diff = Math.max(0, doc.first_response_at.getTime() - createdMs);
        firstResponseMs.push(diff);
        if (!bucket) {
          bucket = { firstResponse: [], resolution: [], samples: 0 };
          perDayBuckets.set(day, bucket);
        }
        bucket.firstResponse.push(diff);
        hasSample = true;
      }

      if (doc.resolved_at instanceof Date) {
        const diff = Math.max(0, doc.resolved_at.getTime() - createdMs);
        resolutionMs.push(diff);
        if (!bucket) {
          bucket = { firstResponse: [], resolution: [], samples: 0 };
          perDayBuckets.set(day, bucket);
        }
        bucket.resolution.push(diff);
        hasSample = true;
      }

      if (hasSample && bucket) {
        bucket.samples += 1;
      }
    }

    const perDay = [...perDayBuckets.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([date, bucket]) => ({
        date,
        sample_count: bucket.samples,
        first_response_median_ms: computePercentile(bucket.firstResponse, 50),
        resolution_median_ms: computePercentile(bucket.resolution, 50),
      }));

    return {
      range: { from: filter.from.toISOString(), to: filter.to.toISOString() },
      first_response: {
        sample_count: firstResponseMs.length,
        median_ms: computePercentile(firstResponseMs, 50),
        p90_ms: computePercentile(firstResponseMs, 90),
        average_ms: computeAverage(firstResponseMs),
      },
      resolution: {
        sample_count: resolutionMs.length,
        median_ms: computePercentile(resolutionMs, 50),
        p90_ms: computePercentile(resolutionMs, 90),
        average_ms: computeAverage(resolutionMs),
      },
      per_day: perDay,
    };
  }

  async getSla(filter: ReportFilter): Promise<ReportSlaResponse> {
    const tickets = (await this.getDb()).collection('tickets');
    const scope = this.buildTicketScope(filter);
    const match = {
      ...scope,
      created_at: { $gte: filter.from, $lte: filter.to },
      'sla.status': { $in: ['ok', 'at_risk', 'breached', 'met'] },
    };

    const groupAccumulator = {
      tracked: { $sum: 1 },
      met: { $sum: { $cond: [{ $eq: ['$sla.status', 'met'] }, 1, 0] } },
      ok: { $sum: { $cond: [{ $eq: ['$sla.status', 'ok'] }, 1, 0] } },
      at_risk: { $sum: { $cond: [{ $eq: ['$sla.status', 'at_risk'] }, 1, 0] } },
      breached: { $sum: { $cond: [{ $eq: ['$sla.status', 'breached'] }, 1, 0] } },
    };

    const facets = await tickets
      .aggregate<{
        overall: SlaFacetRow[];
        byPriority: SlaFacetRow[];
        byTeam: SlaFacetRow[];
      }>([
        { $match: match },
        {
          $facet: {
            overall: [{ $group: { _id: null, ...groupAccumulator } }],
            byPriority: [{ $group: { _id: '$priority', ...groupAccumulator } }],
            byTeam: [{ $group: { _id: '$team_id', ...groupAccumulator } }],
          },
        },
      ])
      .toArray();

    const facet = facets[0];
    const overallRow = facet?.overall[0];
    const teamObjectIds = (facet?.byTeam ?? [])
      .map((row) => row._id)
      .filter((id): id is Types.ObjectId => id instanceof Types.ObjectId);
    const teamNames = await this.lookupTeamNames(teamObjectIds);

    const toCounts = (row: SlaFacetRow | undefined) => {
      const tracked = row?.tracked ?? 0;
      const breached = row?.breached ?? 0;
      return {
        tracked,
        met: row?.met ?? 0,
        ok: row?.ok ?? 0,
        at_risk: row?.at_risk ?? 0,
        breached,
        attainment_pct: computeAttainmentPct(tracked, breached),
      };
    };

    const priorityOrder: Record<TicketPriority, number> = {
      urgent: 0,
      high: 1,
      normal: 2,
      low: 3,
    };

    return {
      range: { from: filter.from.toISOString(), to: filter.to.toISOString() },
      overall: toCounts(overallRow),
      by_priority: (facet?.byPriority ?? [])
        .map((row) => ({
          priority: String(row._id) as TicketPriority,
          ...toCounts(row),
        }))
        .sort((a, b) => priorityOrder[a.priority] - priorityOrder[b.priority]),
      by_team: (facet?.byTeam ?? [])
        .map((row) => {
          const teamId = row._id instanceof Types.ObjectId ? row._id.toHexString() : null;
          return {
            team_id: teamId,
            team_name: teamId ? (teamNames.get(teamId) ?? 'Unknown team') : 'Unassigned',
            ...toCounts(row),
          };
        })
        .sort((a, b) => b.tracked - a.tracked),
    };
  }

  async getAgents(filter: ReportFilter): Promise<ReportAgentsResponse> {
    const db = await this.getDb();
    const tickets = db.collection('tickets');
    const csat = db.collection('csat_responses');
    const scope = this.buildTicketScope(filter);

    const rangeAssignedMatch = {
      ...scope,
      created_at: { $gte: filter.from, $lte: filter.to },
      assignee_id: { $ne: null },
    };
    const openAssignedMatch = {
      ...scope,
      status: { $in: ['new', 'open', 'pending'] },
      assignee_id: { $ne: null },
    };

    const csatMatch: Record<string, unknown> = {
      submitted_at: { $gte: filter.from, $lte: filter.to },
      agent_id: { $ne: null },
    };
    if (filter.teamId) {
      csatMatch.team_id = new Types.ObjectId(filter.teamId);
    }

    const csatPipeline: Document[] = [{ $match: csatMatch }];
    if (filter.channelId) {
      csatPipeline.push(
        {
          $lookup: {
            from: 'tickets',
            localField: 'ticket_id',
            foreignField: '_id',
            as: 'ticket',
          },
        },
        { $unwind: '$ticket' },
        { $match: { 'ticket.channel_id': new Types.ObjectId(filter.channelId) } },
      );
    }
    csatPipeline.push({
      $group: {
        _id: '$agent_id',
        sumRating: { $sum: '$rating' },
        count: { $sum: 1 },
      },
    });

    const [rangeTickets, openCounts, csatRows] = await Promise.all([
      tickets
        .find<{
          assignee_id: Types.ObjectId;
          status: TicketStatus;
          created_at: Date;
          first_response_at: Date | null;
          resolved_at: Date | null;
        }>(rangeAssignedMatch, {
          projection: {
            _id: 0,
            assignee_id: 1,
            status: 1,
            created_at: 1,
            first_response_at: 1,
            resolved_at: 1,
          },
        })
        .toArray(),
      tickets
        .aggregate<{ _id: Types.ObjectId; count: number }>([
          { $match: openAssignedMatch },
          { $group: { _id: '$assignee_id', count: { $sum: 1 } } },
        ])
        .toArray(),
      csat
        .aggregate<{ _id: Types.ObjectId; sumRating: number; count: number }>(csatPipeline)
        .toArray(),
    ]);

    const perAgent = new Map<
      string,
      {
        objectId: Types.ObjectId;
        assignedCount: number;
        resolvedCount: number;
        openCount: number;
        firstResponses: number[];
        resolutions: number[];
        csatSum: number;
        csatCount: number;
      }
    >();

    const ensureAgent = (id: Types.ObjectId) => {
      const hex = id.toHexString();
      let entry = perAgent.get(hex);
      if (!entry) {
        entry = {
          objectId: id,
          assignedCount: 0,
          resolvedCount: 0,
          openCount: 0,
          firstResponses: [],
          resolutions: [],
          csatSum: 0,
          csatCount: 0,
        };
        perAgent.set(hex, entry);
      }
      return entry;
    };

    for (const doc of rangeTickets) {
      const entry = ensureAgent(doc.assignee_id);
      entry.assignedCount += 1;
      if (doc.resolved_at instanceof Date || doc.status === 'resolved' || doc.status === 'closed') {
        entry.resolvedCount += 1;
      }
      const createdMs = doc.created_at.getTime();
      if (doc.first_response_at instanceof Date) {
        entry.firstResponses.push(Math.max(0, doc.first_response_at.getTime() - createdMs));
      }
      if (doc.resolved_at instanceof Date) {
        entry.resolutions.push(Math.max(0, doc.resolved_at.getTime() - createdMs));
      }
    }

    for (const row of openCounts) {
      const entry = ensureAgent(row._id);
      entry.openCount = row.count;
    }

    for (const row of csatRows) {
      const entry = ensureAgent(row._id);
      entry.csatSum = row.sumRating;
      entry.csatCount = row.count;
    }

    const userMap = await this.lookupUsers([...perAgent.values()].map((item) => item.objectId));

    const agents = [...perAgent.entries()]
      .map(([agentId, stats]) => {
        const user = userMap.get(agentId);
        return {
          agent_id: agentId,
          full_name: user?.fullName ?? 'Unknown agent',
          email: user?.email ?? '',
          assigned_count: stats.assignedCount,
          resolved_count: stats.resolvedCount,
          open_count: stats.openCount,
          first_response_median_ms: computePercentile(stats.firstResponses, 50),
          resolution_median_ms: computePercentile(stats.resolutions, 50),
          csat_average:
            stats.csatCount > 0 ? roundDecimal(stats.csatSum / stats.csatCount, 2) : null,
          csat_count: stats.csatCount,
        };
      })
      .sort((a, b) => b.resolved_count - a.resolved_count || b.assigned_count - a.assigned_count);

    return {
      range: { from: filter.from.toISOString(), to: filter.to.toISOString() },
      agents,
    };
  }

  async getCsat(filter: ReportFilter): Promise<ReportCsatResponse> {
    const db = await this.getDb();
    const csat = db.collection('csat_responses');
    const csatMatch: Record<string, unknown> = {
      submitted_at: { $gte: filter.from, $lte: filter.to },
    };
    if (filter.teamId) {
      csatMatch.team_id = new Types.ObjectId(filter.teamId);
    }

    const pipeline: Document[] = [{ $match: csatMatch }];
    if (filter.channelId) {
      pipeline.push(
        {
          $lookup: {
            from: 'tickets',
            localField: 'ticket_id',
            foreignField: '_id',
            as: 'ticket',
          },
        },
        { $unwind: '$ticket' },
        { $match: { 'ticket.channel_id': new Types.ObjectId(filter.channelId) } },
      );
    }

    pipeline.push({
      $facet: {
        summary: [
          {
            $group: {
              _id: null,
              total: { $sum: 1 },
              sumRating: { $sum: '$rating' },
              positive: { $sum: { $cond: [{ $gte: ['$rating', 4] }, 1, 0] } },
            },
          },
        ],
        distribution: [{ $group: { _id: '$rating', count: { $sum: 1 } } }],
        recentComments: [
          { $match: { comment: { $type: 'string', $ne: '' } } },
          { $sort: { submitted_at: -1 } },
          { $limit: 25 },
          {
            $project: {
              _id: 1,
              ticket_id: 1,
              agent_id: 1,
              rating: 1,
              comment: 1,
              submitted_at: 1,
            },
          },
        ],
      },
    });

    const results = await csat
      .aggregate<{
        summary: Array<{ total: number; sumRating: number; positive: number }>;
        distribution: Array<{ _id: number; count: number }>;
        recentComments: Array<{
          _id: Types.ObjectId;
          ticket_id: Types.ObjectId;
          agent_id: Types.ObjectId | null;
          rating: number;
          comment: string;
          submitted_at: Date;
        }>;
      }>(pipeline)
      .toArray();

    const facet = results[0];
    const summaryRow = facet?.summary[0];
    const totalResponses = summaryRow?.total ?? 0;

    const distCounts = new Map<number, number>(
      (facet?.distribution ?? []).map((row) => [Number(row._id), row.count]),
    );
    const ratings: ReadonlyArray<1 | 2 | 3 | 4 | 5> = [1, 2, 3, 4, 5];
    const distribution = ratings.map((rating) => {
      const count = distCounts.get(rating) ?? 0;
      return {
        rating,
        count,
        pct: totalResponses > 0 ? roundDecimal((count / totalResponses) * 100, 1) : 0,
      };
    });

    const recentRows = facet?.recentComments ?? [];
    const ticketIds = recentRows.map((row) => row.ticket_id);
    const agentIds = recentRows
      .map((row) => row.agent_id)
      .filter((id): id is Types.ObjectId => id instanceof Types.ObjectId);

    const [ticketDocs, userMap] = await Promise.all([
      ticketIds.length > 0
        ? db
            .collection<TicketCodeDoc>('tickets')
            .find({ _id: { $in: ticketIds } }, { projection: { _id: 1, code: 1 } })
            .toArray()
        : Promise.resolve([]),
      this.lookupUsers(agentIds),
    ]);

    const ticketCodes = new Map(ticketDocs.map((doc) => [doc._id.toHexString(), doc.code]));

    return {
      range: { from: filter.from.toISOString(), to: filter.to.toISOString() },
      summary: {
        total_responses: totalResponses,
        average_rating:
          totalResponses > 0 && summaryRow
            ? roundDecimal(summaryRow.sumRating / totalResponses, 2)
            : null,
        positive_pct:
          totalResponses > 0 && summaryRow
            ? roundDecimal((summaryRow.positive / totalResponses) * 100, 1)
            : null,
      },
      distribution,
      recent_comments: recentRows.map((row) => {
        const ticketId = row.ticket_id.toHexString();
        const agentId = row.agent_id ? row.agent_id.toHexString() : null;
        return {
          id: row._id.toHexString(),
          ticket_id: ticketId,
          ticket_code: ticketCodes.get(ticketId) ?? null,
          agent_id: agentId,
          agent_name: agentId ? (userMap.get(agentId)?.fullName ?? null) : null,
          rating: row.rating,
          comment: row.comment,
          submitted_at: row.submitted_at.toISOString(),
        };
      }),
    };
  }
}
