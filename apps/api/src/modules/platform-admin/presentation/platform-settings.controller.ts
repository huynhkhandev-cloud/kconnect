import {
  Body,
  Controller,
  Get,
  Post,
  Put,
  Delete,
  HttpCode,
  Param,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { z } from 'zod';
import { ZodValidationPipe } from '../../../common/http/zod-validation.pipe';
import { SkipTenantGuard } from '../../../common/tenancy/workspace-capability.decorator';
import { SettingsService } from '../application/settings.service';
import { PlatformAccess, PlatformGuard, type AdminRequest } from './platform.guard';
import {
  settingsBody,
  announcementBody,
  announcementUpdate,
  announcementDelete,
  id,
} from './platform.dto';

@Controller('admin')
@SkipTenantGuard()
@UseGuards(PlatformGuard)
export class PlatformSettingsController {
  constructor(private readonly settings: SettingsService) {}

  @Get('platform-settings')
  @PlatformAccess(['super_admin'])
  policy() {
    return this.settings.policy();
  }

  @Put('platform-settings')
  @PlatformAccess(['super_admin'], true)
  updatePolicy(
    @Req() req: AdminRequest,
    @Body(new ZodValidationPipe(settingsBody)) body: z.infer<typeof settingsBody>,
  ) {
    return this.settings.updatePolicy(req.actor, body);
  }

  @Get('announcements')
  @PlatformAccess(['super_admin'])
  list() {
    return this.settings.announcements();
  }

  @Post('announcements')
  @HttpCode(200)
  @PlatformAccess(['super_admin'], true)
  create(
    @Req() req: AdminRequest,
    @Body(new ZodValidationPipe(announcementBody)) body: z.infer<typeof announcementBody>,
  ) {
    return this.settings.saveAnnouncement(req.actor, body);
  }

  @Put('announcements/:id')
  @PlatformAccess(['super_admin'], true)
  update(
    @Req() req: AdminRequest,
    @Param('id', new ZodValidationPipe(id)) noticeId: string,
    @Body(new ZodValidationPipe(announcementUpdate)) body: z.infer<typeof announcementUpdate>,
  ) {
    return this.settings.saveAnnouncement(req.actor, body, noticeId);
  }

  @Delete('announcements/:id')
  @PlatformAccess(['super_admin'], true)
  remove(
    @Req() req: AdminRequest,
    @Param('id', new ZodValidationPipe(id)) noticeId: string,
    @Body(new ZodValidationPipe(announcementDelete)) body: z.infer<typeof announcementDelete>,
  ) {
    return this.settings.deleteAnnouncement(req.actor, noticeId, body);
  }
}

@Controller('platform')
export class PlatformNoticesController {
  constructor(private readonly settings: SettingsService) {}

  @Get('notices')
  notices() {
    return this.settings.notices();
  }
}
