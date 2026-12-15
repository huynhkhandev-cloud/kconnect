import { Inject, Injectable } from '@nestjs/common';
import type { Readable } from 'node:stream';
import type {
  ReportAgentsResponse,
  ReportCsatResponse,
  ReportExportQuery,
  ReportOverviewResponse,
  ReportQuery,
  ReportResponseTimesResponse,
  ReportSlaResponse,
} from '@kconnect/shared';
import { createCsvStream, resolveReportDateRange } from '../domain/report-stats.util';
import {
  REPORTS_REPOSITORY,
  type ReportFilter,
  type ReportsRepository,
} from '../domain/reports.repository';

@Injectable()
export class ReportsService {
  constructor(
    @Inject(REPORTS_REPOSITORY)
    private readonly reportsRepo: ReportsRepository,
  ) {}

  private toFilter(query: ReportQuery): ReportFilter {
    const { from, to } = resolveReportDateRange(query.from, query.to);
    return {
      from,
      to,
      teamId: query.team_id,
      channelId: query.channel_id,
    };
  }

  getOverview(query: ReportQuery): Promise<ReportOverviewResponse> {
    return this.reportsRepo.getOverview(this.toFilter(query));
  }

  getResponseTimes(query: ReportQuery): Promise<ReportResponseTimesResponse> {
    return this.reportsRepo.getResponseTimes(this.toFilter(query));
  }

  getSla(query: ReportQuery): Promise<ReportSlaResponse> {
    return this.reportsRepo.getSla(this.toFilter(query));
  }

  getAgents(query: ReportQuery): Promise<ReportAgentsResponse> {
    return this.reportsRepo.getAgents(this.toFilter(query));
  }

  getCsat(query: ReportQuery): Promise<ReportCsatResponse> {
    return this.reportsRepo.getCsat(this.toFilter(query));
  }

  async exportCsv(query: ReportExportQuery): Promise<{ filename: string; stream: Readable }> {
    const filter = this.toFilter(query);
    const filename = `kconnect-${query.report}.csv`;

    switch (query.report) {
      case 'overview': {
        const data = await this.reportsRepo.getOverview(filter);
        return {
          filename,
          stream: createCsvStream(
            ['date', 'created', 'resolved'],
            data.per_day.map((row) => [row.date, row.created, row.resolved]),
          ),
        };
      }
      case 'response_times': {
        const data = await this.reportsRepo.getResponseTimes(filter);
        return {
          filename,
          stream: createCsvStream(
            ['date', 'sample_count', 'first_response_median_ms', 'resolution_median_ms'],
            data.per_day.map((row) => [
              row.date,
              row.sample_count,
              row.first_response_median_ms ?? '',
              row.resolution_median_ms ?? '',
            ]),
          ),
        };
      }
      case 'sla': {
        const data = await this.reportsRepo.getSla(filter);
        const rows: Array<Array<unknown>> = [
          [
            'overall',
            'all',
            data.overall.tracked,
            data.overall.met,
            data.overall.ok,
            data.overall.at_risk,
            data.overall.breached,
            data.overall.attainment_pct ?? '',
          ],
          ...data.by_priority.map((row) => [
            'priority',
            row.priority,
            row.tracked,
            row.met,
            row.ok,
            row.at_risk,
            row.breached,
            row.attainment_pct ?? '',
          ]),
          ...data.by_team.map((row) => [
            'team',
            row.team_name,
            row.tracked,
            row.met,
            row.ok,
            row.at_risk,
            row.breached,
            row.attainment_pct ?? '',
          ]),
        ];
        return {
          filename,
          stream: createCsvStream(
            [
              'dimension',
              'segment',
              'tracked',
              'met',
              'ok',
              'at_risk',
              'breached',
              'attainment_pct',
            ],
            rows,
          ),
        };
      }
      case 'agents': {
        const data = await this.reportsRepo.getAgents(filter);
        return {
          filename,
          stream: createCsvStream(
            [
              'agent_id',
              'full_name',
              'email',
              'assigned_count',
              'resolved_count',
              'open_count',
              'first_response_median_ms',
              'resolution_median_ms',
              'csat_average',
              'csat_count',
            ],
            data.agents.map((row) => [
              row.agent_id,
              row.full_name,
              row.email,
              row.assigned_count,
              row.resolved_count,
              row.open_count,
              row.first_response_median_ms ?? '',
              row.resolution_median_ms ?? '',
              row.csat_average ?? '',
              row.csat_count,
            ]),
          ),
        };
      }
      case 'csat': {
        const data = await this.reportsRepo.getCsat(filter);
        return {
          filename,
          stream: createCsvStream(
            ['ticket_code', 'ticket_id', 'agent_name', 'rating', 'comment', 'submitted_at'],
            data.recent_comments.map((row) => [
              row.ticket_code ?? '',
              row.ticket_id,
              row.agent_name ?? '',
              row.rating,
              row.comment,
              row.submitted_at,
            ]),
          ),
        };
      }
    }
  }
}
