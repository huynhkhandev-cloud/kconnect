import type {
  ReportAgentsResponse,
  ReportCsatResponse,
  ReportOverviewResponse,
  ReportResponseTimesResponse,
  ReportSlaResponse,
} from '@kconnect/shared';

export interface ReportFilter {
  from: Date;
  to: Date;
  teamId?: string;
  channelId?: string;
}

export const REPORTS_REPOSITORY = Symbol('REPORTS_REPOSITORY');

export interface ReportsRepository {
  getOverview(filter: ReportFilter): Promise<ReportOverviewResponse>;
  getResponseTimes(filter: ReportFilter): Promise<ReportResponseTimesResponse>;
  getSla(filter: ReportFilter): Promise<ReportSlaResponse>;
  getAgents(filter: ReportFilter): Promise<ReportAgentsResponse>;
  getCsat(filter: ReportFilter): Promise<ReportCsatResponse>;
}
