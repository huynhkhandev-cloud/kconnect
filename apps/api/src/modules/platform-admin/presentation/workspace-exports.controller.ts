import {
  Body,
  Controller,
  Get,
  Post,
  HttpCode,
  Header,
  Param,
  Req,
  StreamableFile,
  UseGuards,
} from '@nestjs/common';
import type { z } from 'zod';
import { SkipEnvelope } from '../../../common/http/envelope.decorator';
import { ZodValidationPipe } from '../../../common/http/zod-validation.pipe';
import { SkipTenantGuard } from '../../../common/tenancy/workspace-capability.decorator';
import { WorkspaceLifecycleService } from '../application/workspace-lifecycle.service';
import { PlatformAccess, PlatformGuard, type AdminRequest } from './platform.guard';
import { id, reasonBody } from './platform.dto';

@Controller('admin/workspaces/:id')
@SkipTenantGuard()
@UseGuards(PlatformGuard)
@PlatformAccess(['super_admin'])
export class WorkspaceExportsController {
  constructor(private readonly lifecycle: WorkspaceLifecycleService) {}

  @Post('export')
  @HttpCode(200)
  enqueue(
    @Req() req: AdminRequest,
    @Param('id', new ZodValidationPipe(id)) workspaceId: string,
    @Body(new ZodValidationPipe(reasonBody)) body: z.infer<typeof reasonBody>,
  ) {
    return this.lifecycle.enqueue(req.actor, workspaceId, body.reason);
  }

  @Get('exports/:exportId')
  @Header('Cache-Control', 'private, no-store')
  status(
    @Req() req: AdminRequest,
    @Param('id', new ZodValidationPipe(id)) workspaceId: string,
    @Param('exportId', new ZodValidationPipe(id)) exportId: string,
  ) {
    return this.lifecycle.status(req.actor, workspaceId, exportId);
  }

  @Get('exports/:exportId/download')
  @Header('Cache-Control', 'private, no-store')
  @SkipEnvelope()
  async download(
    @Req() req: AdminRequest,
    @Param('id', new ZodValidationPipe(id)) workspaceId: string,
    @Param('exportId', new ZodValidationPipe(id)) exportId: string,
  ) {
    const stream = await this.lifecycle.download(req.actor, workspaceId, exportId);
    return new StreamableFile(stream, {
      type: 'application/zip',
      disposition: 'attachment; filename="workspace-' + workspaceId + '.zip"',
    });
  }
}
