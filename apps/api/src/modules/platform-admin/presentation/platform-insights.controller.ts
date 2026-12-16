import { Controller, Get, Header, Query, Req, StreamableFile, UseGuards } from '@nestjs/common';
import type { z } from 'zod';
import { SkipEnvelope } from '../../../common/http/envelope.decorator';
import { ZodValidationPipe } from '../../../common/http/zod-validation.pipe';
import { SkipTenantGuard } from '../../../common/tenancy/workspace-capability.decorator';
import { createCsvStream } from '../../reports';
import { PlatformInsightsService } from '../application/platform-insights.service';
import { PlatformAccess, PlatformGuard, type AdminRequest } from './platform.guard';
import { searchQuery } from './platform.dto';

@Controller('admin')
@SkipTenantGuard()
@UseGuards(PlatformGuard)
@PlatformAccess(['super_admin', 'support', 'finance'])
export class PlatformInsightsController {
  constructor(private readonly insights: PlatformInsightsService) {}

  @Get('search')
  @Header('Cache-Control', 'private, no-store')
  search(
    @Req() req: AdminRequest,
    @Query(new ZodValidationPipe(searchQuery)) query: z.infer<typeof searchQuery>,
  ) {
    return this.insights.locate(req.actor, query.q);
  }

  @Get('dashboard/summary')
  @Header('Cache-Control', 'private, no-store')
  summary(@Req() req: AdminRequest) {
    return this.insights.summary(req.actor);
  }

  @Get('dashboard/summary/export')
  @Header('Cache-Control', 'private, no-store')
  @SkipEnvelope()
  async export(@Req() req: AdminRequest) {
    const { top_usage, platform_role: _role, ...summary } = await this.insights.summary(req.actor);
    const rows: unknown[][] = [];
    for (const [metric, value] of Object.entries(summary)) {
      if (typeof value === 'object') {
        for (const [group, amount] of Object.entries(value))
          rows.push([metric, group, amount, '', '']);
      } else rows.push([metric, '', value, '', '']);
    }
    for (const row of top_usage)
      rows.push(['top_usage', row.bucket_key, row.used, row.granted, row.slug]);
    return new StreamableFile(
      createCsvStream(['metric', 'group', 'value', 'capacity', 'workspace'], rows),
      {
        type: 'text/csv; charset=utf-8',
        disposition: 'attachment; filename="platform-summary.csv"',
      },
    );
  }
}
