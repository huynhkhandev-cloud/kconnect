import { RequireWorkspaceCapability } from '../../../common/tenancy/workspace-capability.decorator';
import { Controller, Delete, HttpCode, HttpStatus, Param, Post, Req } from '@nestjs/common';
import {
  objectIdSchema,
  type ContactDataExportResponse,
  type ContactErasureResponse,
} from '@kconnect/shared';
import type { Request } from 'express';
import { CurrentUser, Roles } from '../../../common/auth/auth.decorator';
import type { AuthenticatedUser } from '../../../common/auth/auth-user.types';
import { extractHttpAuditContext } from '../../../common/http/request-audit.util';
import { ZodValidationPipe } from '../../../common/http/zod-validation.pipe';
import { PrivacyService } from '../application/privacy.service';

@Roles('admin')
@Controller('contacts')
export class PrivacyController {
  constructor(private readonly privacyService: PrivacyService) {}

  @Post(':id/export')
  @RequireWorkspaceCapability('export')
  @HttpCode(HttpStatus.OK)
  exportContactData(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id', new ZodValidationPipe(objectIdSchema)) contactId: string,
    @Req() req: Request,
  ): Promise<ContactDataExportResponse> {
    return this.privacyService.exportContactData(actor, contactId, extractHttpAuditContext(req));
  }

  @Delete(':id/personal-data')
  @HttpCode(HttpStatus.OK)
  eraseContactPersonalData(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id', new ZodValidationPipe(objectIdSchema)) contactId: string,
    @Req() req: Request,
  ): Promise<ContactErasureResponse> {
    return this.privacyService.eraseContactPersonalData(
      actor,
      contactId,
      extractHttpAuditContext(req),
    );
  }
}
