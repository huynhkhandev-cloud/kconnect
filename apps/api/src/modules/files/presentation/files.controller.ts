import {
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  Optional,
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
import { CurrentUser, Public } from '../../../common/auth/auth.decorator';
import type { AuthenticatedUser } from '../../../common/auth/auth-user.types';
import {
  AUTH_USER_LOOKUP,
  type AuthUserLookupPort,
} from '../../../common/auth/auth-user-lookup.port';
import { verifyAccessToken } from '../../../common/auth/jwt-token.util';
import { getPermissionsForRole } from '../../../common/auth/permission-matrix.constants';
import { verifyWidgetSessionToken } from '../../../common/auth/widget-session-token.util';
import { AppConfigService } from '../../../common/config/app-config.service';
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

type ResolvedCaller =
  | { kind: 'user'; user: AuthenticatedUser }
  | { kind: 'contact'; contactId: string; channelId: string };

// Allow Multer to buffer slightly over 10 MB so FilesService can emit standard 400 `file_too_large`
const MULTER_HARD_CAP_BYTES = 20 * 1024 * 1024;

@Controller('files')
export class FilesController {
  constructor(
    private readonly filesService: FilesService,
    private readonly config: AppConfigService,
    @Optional()
    @Inject(AUTH_USER_LOOKUP)
    private readonly userLookup?: AuthUserLookupPort,
  ) {}

  @Public()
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
    @Req() req: Request,
    @UploadedFile() file: MulterMemoryFile | undefined,
  ): Promise<AttachmentResponse> {
    const caller = await this.resolveDualCaller(req);
    if (!file) {
      throw new AppError('validation_failed', 'Multipart field "file" is required');
    }

    const created =
      caller.kind === 'user'
        ? await this.filesService.uploadForUser(caller.user, file)
        : await this.filesService.uploadForContact(caller.contactId, file);

    return presentAttachment(created);
  }

  @Public()
  @SkipEnvelope()
  @Get(':id')
  async download(
    @Req() req: Request,
    @Param(new ZodValidationPipe(fileIdParamSchema)) params: FileIdParam,
    @Res({ passthrough: true }) res: Response,
  ): Promise<StreamableFile> {
    const caller = await this.resolveDualCaller(req);
    const result =
      caller.kind === 'user'
        ? await this.filesService.downloadForUser(caller.user, params.id)
        : await this.filesService.downloadForContact(caller.contactId, params.id);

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

  private async resolveDualCaller(req: Request): Promise<ResolvedCaller> {
    const authHeader = req.headers.authorization;
    if (typeof authHeader === 'string' && authHeader.startsWith('Bearer ')) {
      const token = authHeader.slice('Bearer '.length).trim();
      if (!token) {
        throw new AppError('unauthenticated', 'Authentication required');
      }
      const claims = verifyAccessToken(token, this.config.get('JWT_ACCESS_SECRET'));
      if (!this.userLookup) {
        return {
          kind: 'user',
          user: {
            id: claims.sub,
            role: claims.role,
            sid: claims.sid,
            permissions: getPermissionsForRole(claims.role, false),
            teamMemberships: [],
          },
        };
      }
      const snapshot = await this.userLookup.findAuthSnapshotById(claims.sub);
      if (!snapshot) {
        throw new AppError('unauthenticated', 'Authentication required');
      }
      if (snapshot.status === 'disabled') {
        throw new AppError('account_disabled', 'Account has been disabled');
      }
      if (snapshot.status !== 'active') {
        throw new AppError('unauthenticated', 'Account is not active');
      }
      const isTeamLead = snapshot.teamMemberships.some((m) => m.role === 'lead');
      return {
        kind: 'user',
        user: {
          id: snapshot.id,
          role: snapshot.role,
          sid: claims.sid,
          permissions: getPermissionsForRole(snapshot.role, isTeamLead),
          teamMemberships: snapshot.teamMemberships,
        },
      };
    }

    const widgetHeader = req.headers['x-widget-session'];
    const widgetToken = Array.isArray(widgetHeader) ? widgetHeader[0] : widgetHeader;
    if (typeof widgetToken === 'string' && widgetToken.trim().length > 0) {
      const claims = verifyWidgetSessionToken(
        widgetToken.trim(),
        this.config.get('JWT_ACCESS_SECRET'),
      );
      return {
        kind: 'contact',
        contactId: claims.contactId,
        channelId: claims.channelId,
      };
    }

    throw new AppError('unauthenticated', 'Authentication required');
  }
}
