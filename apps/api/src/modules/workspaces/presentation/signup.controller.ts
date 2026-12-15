import { Body, Controller, Get, HttpCode, HttpStatus, Post, Query, Req } from '@nestjs/common';
import {
  signupRequestSchema,
  verifyEmailRequestSchema,
  type SignupRequest,
  type VerifyEmailRequest,
} from '@kconnect/shared';
import type { Request } from 'express';
import { CurrentUser, Public } from '../../../common/auth/auth.decorator';
import type { AuthenticatedUser } from '../../../common/auth/auth-user.types';
import { ThrottleProfile } from '../../../common/http/throttle-profile.decorator';
import { ZodValidationPipe } from '../../../common/http/zod-validation.pipe';
import type { RequestWithId } from '../../../common/logging/logging.config';
import {
  RequireWorkspaceCapability,
  SkipTenantGuard,
} from '../../../common/tenancy/workspace-capability.decorator';
import { presentAuthUserSummary, type RequestAuditContext } from '../../users';
import { SignupService } from '../application/signup.service';

function extractAuditContext(req: Request): RequestAuditContext {
  const withId = req as RequestWithId;
  return {
    ip: req.ip ?? null,
    userAgent: typeof req.headers['user-agent'] === 'string' ? req.headers['user-agent'] : null,
    requestId: withId.requestId ?? null,
  };
}

@Controller()
export class SignupController {
  constructor(private readonly signupService: SignupService) {}

  @Get('workspaces/slug-available')
  @Public()
  async checkSlugAvailable(@Query('slug') slug = '') {
    return this.signupService.checkSlugAvailability(slug);
  }

  @Post('auth/signup')
  @Public()
  @ThrottleProfile('login')
  @HttpCode(HttpStatus.CREATED)
  async signup(
    @Body(new ZodValidationPipe(signupRequestSchema)) body: SignupRequest,
    @Req() req: Request,
  ) {
    const result = await this.signupService.signup(body, extractAuditContext(req));
    return {
      access_token: result.tokens.accessToken,
      refresh_token: result.tokens.refreshToken,
      expires_in: result.tokens.expiresIn,
      user: presentAuthUserSummary(result.tokens.user, {
        workspaceId: result.tokens.workspaceId,
        workspaceRole: result.tokens.workspaceRole,
      }),
      workspace: result.workspace,
      default_team_id: result.default_team_id,
      default_channel_id: result.default_channel_id,
      ...(result.email_verification_token
        ? { email_verification_token: result.email_verification_token }
        : {}),
    };
  }

  @Post('auth/verify-email')
  @Public()
  @HttpCode(HttpStatus.OK)
  async verifyEmail(
    @Body(new ZodValidationPipe(verifyEmailRequestSchema)) body: VerifyEmailRequest,
    @Req() req: Request,
  ) {
    return this.signupService.verifyEmail(body, extractAuditContext(req));
  }

  @Post('auth/resend-verification')
  @SkipTenantGuard()
  @ThrottleProfile('login')
  @HttpCode(HttpStatus.OK)
  async resendVerification(@CurrentUser() actor: AuthenticatedUser, @Req() req: Request) {
    return this.signupService.resendVerification(actor, extractAuditContext(req));
  }

  @Get('workspaces/current/onboarding')
  @RequireWorkspaceCapability('inbox_read')
  async getOnboardingStatus(@CurrentUser() actor: AuthenticatedUser) {
    return this.signupService.getOnboardingStatus(actor);
  }
}
