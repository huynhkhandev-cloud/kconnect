import { Controller, Get, Query, Res, StreamableFile } from '@nestjs/common';
import {
  reportExportQuerySchema,
  reportQuerySchema,
  type ReportAgentsResponse,
  type ReportCsatResponse,
  type ReportExportQuery,
  type ReportOverviewResponse,
  type ReportQuery,
  type ReportResponseTimesResponse,
  type ReportSlaResponse,
} from '@kconnect/shared';
import type { Response } from 'express';
import { AllowApiToken, Roles } from '../../../common/auth/auth.decorator';
import { SkipEnvelope } from '../../../common/http/envelope.decorator';
import { ZodValidationPipe } from '../../../common/http/zod-validation.pipe';
import { ReportsService } from '../application/reports.service';

@Roles('manager', 'admin')
@Controller('reports')
export class ReportsController {
  constructor(private readonly reportsService: ReportsService) {}

  @Get('overview')
  @AllowApiToken('reports:read')
  getOverview(
    @Query(new ZodValidationPipe(reportQuerySchema)) query: ReportQuery,
  ): Promise<ReportOverviewResponse> {
    return this.reportsService.getOverview(query);
  }

  @Get('response-times')
  @AllowApiToken('reports:read')
  getResponseTimes(
    @Query(new ZodValidationPipe(reportQuerySchema)) query: ReportQuery,
  ): Promise<ReportResponseTimesResponse> {
    return this.reportsService.getResponseTimes(query);
  }

  @Get('sla')
  @AllowApiToken('reports:read')
  getSla(
    @Query(new ZodValidationPipe(reportQuerySchema)) query: ReportQuery,
  ): Promise<ReportSlaResponse> {
    return this.reportsService.getSla(query);
  }

  @Get('agents')
  @AllowApiToken('reports:read')
  getAgents(
    @Query(new ZodValidationPipe(reportQuerySchema)) query: ReportQuery,
  ): Promise<ReportAgentsResponse> {
    return this.reportsService.getAgents(query);
  }

  @Get('csat')
  @AllowApiToken('reports:read')
  getCsat(
    @Query(new ZodValidationPipe(reportQuerySchema)) query: ReportQuery,
  ): Promise<ReportCsatResponse> {
    return this.reportsService.getCsat(query);
  }

  @SkipEnvelope()
  @Get('export')
  @AllowApiToken('reports:read')
  async exportCsv(
    @Query(new ZodValidationPipe(reportExportQuerySchema)) query: ReportExportQuery,
    @Res({ passthrough: true }) res: Response,
  ): Promise<StreamableFile> {
    const { filename, stream } = await this.reportsService.exportCsv(query);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'private, no-store');

    return new StreamableFile(stream, {
      type: 'text/csv; charset=utf-8',
    });
  }
}
