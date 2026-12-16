import { Body, Controller, Get, HttpCode, HttpStatus, Post, Req } from '@nestjs/common';
import {
  acceptInviteRequestSchema,
  forgotPasswordRequestSchema,
  loginRequestSchema,
  logoutRequestSchema,
  refreshRequestSchema,
  resetPasswordRequestSchema,
  switchWorkspaceRequestSchema,
  twoFactorChallengeRequestSchema,
  twoFactorDisableRequestSchema,
  twoFactorVerifyRequestSchema,
  type AcceptInviteRequest,
  type AuthMeResponse,
  type AuthTokensResponse,
  type ForgotPasswordRequest,
  type LoginRequest,
  type LoginResponse,
  type LogoutRequest,
  type RefreshRequest,
  type ResetPasswordRequest,
  type SwitchWorkspaceRequest,
  type TwoFactorChallengeRequest,
  type TwoFactorDisableRequest,
  type TwoFactorEnableResponse,
  type TwoFactorSetupResponse,
  type TwoFactorVerifyRequest,
} from '@kconnect/shared';
import type { Request } from 'express';
import { CurrentUser, Public } from '../../../common/auth/auth.decorator';
import type { AuthenticatedUser } from '../../../common/auth/auth-user.types';
import { ThrottleProfile } from '../../../common/http/throttle-profile.decorator';
import { ZodValidationPipe } from '../../../common/http/zod-validation.pipe';
import type { RequestWithId } from '../../../common/logging/logging.config';
import {
  OptionalWorkspace,
  SkipTenantGuard,
} from '../../../common/tenancy/workspace-capability.decorator';
import { presentAuthUserSummary, type RequestAuditContext } from '../../users';
import {
  AuthService,
  isMfaChallengeResult,
  type IssuedAuthTokens,
} from '../application/auth.service';

function extractAuditContext(req: Request): RequestAuditContext {
  const withId = req as RequestWithId;
  return {
    ip: req.ip ?? null,
    userAgent: typeof req.headers['user-agent'] === 'string' ? req.headers['user-agent'] : null,
    requestId: withId.requestId ?? null,
  };
}

function presentTokens(issued: IssuedAuthTokens): AuthTokensResponse {
  return {
    access_token: issued.accessToken,
    refresh_token: issued.refreshToken,
    expires_in: issued.expiresIn,
    user: presentAuthUserSummary(issued.user, {
      workspaceId: issued.workspaceId,
      workspaceRole: issued.workspaceRole,
    }),
  };
}

@Controller('auth')
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  @Post('login')
  @Public()
  @ThrottleProfile('login')
  @HttpCode(HttpStatus.OK)
  async login(
    @Body(new ZodValidationPipe(loginRequestSchema)) body: LoginRequest,
    @Req() req: Request,
  ): Promise<LoginResponse> {
    const result = await this.authService.login(body, extractAuditContext(req));
    if (isMfaChallengeResult(result)) {
      return {
        mfa_required: true,
        challenge_token: result.challengeToken,
      };
    }
    return presentTokens(result);
  }

  @Post('2fa/challenge')
  @Public()
  @ThrottleProfile('login')
  @HttpCode(HttpStatus.OK)
  async verifyMfaChallenge(
    @Body(new ZodValidationPipe(twoFactorChallengeRequestSchema)) body: TwoFactorChallengeRequest,
    @Req() req: Request,
  ): Promise<AuthTokensResponse> {
    const issued = await this.authService.verifyMfaChallenge(body, extractAuditContext(req));
    return presentTokens(issued);
  }

  @Post('2fa/setup')
  @HttpCode(HttpStatus.OK)
  async setupTwoFactor(@CurrentUser() actor: AuthenticatedUser): Promise<TwoFactorSetupResponse> {
    return this.authService.setupTwoFactor(actor);
  }

  @Post('2fa/verify')
  @HttpCode(HttpStatus.OK)
  async verifyTwoFactor(
    @CurrentUser() actor: AuthenticatedUser,
    @Body(new ZodValidationPipe(twoFactorVerifyRequestSchema)) body: TwoFactorVerifyRequest,
    @Req() req: Request,
  ): Promise<TwoFactorEnableResponse> {
    return this.authService.verifyAndEnableTwoFactor(actor, body, extractAuditContext(req));
  }

  @Post('2fa/disable')
  @HttpCode(HttpStatus.OK)
  async disableTwoFactor(
    @CurrentUser() actor: AuthenticatedUser,
    @Body(new ZodValidationPipe(twoFactorDisableRequestSchema)) body: TwoFactorDisableRequest,
    @Req() req: Request,
  ): Promise<{ disabled: true }> {
    return this.authService.disableTwoFactor(actor, body, extractAuditContext(req));
  }

  @Post('refresh')
  @Public()
  @HttpCode(HttpStatus.OK)
  async refresh(
    @Body(new ZodValidationPipe(refreshRequestSchema)) body: RefreshRequest,
    @Req() req: Request,
  ): Promise<AuthTokensResponse> {
    const issued = await this.authService.refresh(body, extractAuditContext(req));
    return presentTokens(issued);
  }

  @Post('logout')
  @SkipTenantGuard()
  @HttpCode(HttpStatus.OK)
  async logout(
    @CurrentUser() actor: AuthenticatedUser,
    @Body(new ZodValidationPipe(logoutRequestSchema)) body: LogoutRequest,
    @Req() req: Request,
  ): Promise<{ revoked: boolean }> {
    return this.authService.logout(actor, body, extractAuditContext(req));
  }

  @Post('logout-all')
  @SkipTenantGuard()
  @HttpCode(HttpStatus.OK)
  async logoutAll(
    @CurrentUser() actor: AuthenticatedUser,
    @Req() req: Request,
  ): Promise<{ revoked_count: number }> {
    return this.authService.logoutAll(actor, extractAuditContext(req));
  }

  @Post('switch-workspace')
  @SkipTenantGuard()
  @HttpCode(HttpStatus.OK)
  async switchWorkspace(
    @CurrentUser() actor: AuthenticatedUser,
    @Body(new ZodValidationPipe(switchWorkspaceRequestSchema)) body: SwitchWorkspaceRequest,
    @Req() req: Request,
  ): Promise<AuthTokensResponse> {
    const issued = await this.authService.switchWorkspace(
      actor,
      body.workspace_id,
      extractAuditContext(req),
    );
    return presentTokens(issued);
  }

  @Post('forgot-password')
  @Public()
  @ThrottleProfile('login')
  @HttpCode(HttpStatus.ACCEPTED)
  async forgotPassword(
    @Body(new ZodValidationPipe(forgotPasswordRequestSchema)) body: ForgotPasswordRequest,
    @Req() req: Request,
  ): Promise<{ accepted: true }> {
    return this.authService.forgotPassword(body, extractAuditContext(req));
  }

  @Post('reset-password')
  @Public()
  @HttpCode(HttpStatus.OK)
  async resetPassword(
    @Body(new ZodValidationPipe(resetPasswordRequestSchema)) body: ResetPasswordRequest,
    @Req() req: Request,
  ): Promise<{ reset: true }> {
    return this.authService.resetPassword(body, extractAuditContext(req));
  }

  @Post('accept-invite')
  @Public()
  @HttpCode(HttpStatus.OK)
  async acceptInvite(
    @Body(new ZodValidationPipe(acceptInviteRequestSchema)) body: AcceptInviteRequest,
    @Req() req: Request,
  ): Promise<AuthTokensResponse> {
    const issued = await this.authService.acceptInvite(body, extractAuditContext(req));
    return presentTokens(issued);
  }

  @Get('me')
  @OptionalWorkspace()
  async me(@CurrentUser() actor: AuthenticatedUser): Promise<AuthMeResponse> {
    const { user, twoFactorSetupRequired } = await this.authService.getMe(actor);
    return {
      user: presentAuthUserSummary(user, {
        workspaceId: actor.workspaceId,
        workspaceRole: actor.workspaceRole,
      }),
      permissions: actor.permissions,
      team_memberships: actor.teamMemberships.map((m) => ({
        team_id: m.teamId,
        role: m.role,
      })),
      last_login_at: user.lastLoginAt ? user.lastLoginAt.toISOString() : null,
      two_factor_setup_required: twoFactorSetupRequired,
    };
  }
}
