import {
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Req,
  Res,
  StreamableFile,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { fileIdParamSchema, type AttachmentResponse, type FileIdParam } from '@kconnect/shared';
import type { Request, Response } from 'express';
import multer from 'multer';
import { CurrentUser, AllowWidgetSession } from '../../../common/auth/auth.decorator';
import type { AuthenticatedUser } from '../../../common/auth/auth-user.types';
import type { WidgetSessionClaims } from '../../../common/auth/widget-session-token.util';
import { TenantContext } from '../../../common/tenancy/tenant-context.util';
import { WorkspacesService } from '../../workspaces';
import { AppError } from '../../../common/errors/app-error.util';
import { SkipEnvelope } from '../../../common/http/envelope.decorator';
import { ZodValidationPipe } from '../../../common/http/zod-validation.pipe';
import { FilesService } from '../application/files.service';
import { presentAttachment } from './attachment.presenter';

interface MulterMemoryFile {
  originalname: string;
  size: number;
  buffer: Buffer;
}

interface FileRequest extends Request {
  user?: AuthenticatedUser;
  widgetSession?: WidgetSessionClaims;
}

// Allow Multer to buffer slightly over 10 MB so FilesService can emit standard 400 `file_too_large`
const MULTER_HARD_CAP_BYTES = 20 * 1024 * 1024;

@Controller('files')
export class FilesController {
  constructor(
    private readonly filesService: FilesService,
    private readonly tenants: WorkspacesService,
  ) {}

  @AllowWidgetSession()
  @Post()
  @HttpCode(HttpStatus.CREATED)
  @UseInterceptors(
    FileInterceptor('file', {
      storage: multer.memoryStorage(),
      limits: {
        fileSize: MULTER_HARD_CAP_BYTES,
        files: 1,
      },
    }),
  )
  async upload(
    @Req() req: FileRequest,
    @UploadedFile() file: MulterMemoryFile | undefined,
  ): Promise<AttachmentResponse> {
    if (!file) {
      throw new AppError('validation_failed', 'Multipart field "file" is required');
    }

    const created = req.user
      ? await this.filesService.uploadForUser(req.user, file)
      : await this.withWidget(req, (id) => this.filesService.uploadForContact(id, file));

    return presentAttachment(created);
  }

  @AllowWidgetSession()
  @SkipEnvelope()
  @Get(':id')
  async download(
    @Req() req: FileRequest,
    @Param(new ZodValidationPipe(fileIdParamSchema)) params: FileIdParam,
    @Res({ passthrough: true }) res: Response,
  ): Promise<StreamableFile> {
    const result = req.user
      ? await this.filesService.downloadForUser(req.user, params.id)
      : await this.withWidget(req, (id) => this.filesService.downloadForContact(id, params.id));

    res.setHeader('Content-Type', result.attachment.mimeType);
    res.setHeader('Content-Disposition', result.contentDisposition);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', 'sandbox');
    res.setHeader('Cache-Control', 'private, no-store');

    return new StreamableFile(result.stream, {
      type: result.attachment.mimeType,
      length: result.attachment.sizeBytes,
    });
  }

  @Delete(':id')
  @HttpCode(HttpStatus.OK)
  async remove(
    @CurrentUser() actor: AuthenticatedUser,
    @Param(new ZodValidationPipe(fileIdParamSchema)) params: FileIdParam,
  ): Promise<{ deleted: true }> {
    return this.filesService.deleteForUser(actor, params.id);
  }

  private async withWidget<T>(req: FileRequest, work: (contactId: string) => Promise<T>) {
    const session = req.widgetSession;
    if (!session) throw new AppError('unauthenticated', 'Authentication required');
    const tenant = await this.tenants.resolveWidgetWorkspace(session.channelId);
    const run = () => work(session.contactId);
    return tenant ? TenantContext.run(tenant, run) : run();
  }
}
