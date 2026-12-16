import { Inject, Injectable, Optional } from '@nestjs/common';
import { EventEmitter2, OnEvent } from '@nestjs/event-emitter';
import type {
  AcceptInviteRequest,
  ForgotPasswordRequest,
  LoginRequest,
  PlatformRole,
  LogoutRequest,
  RefreshRequest,
  ResetPasswordRequest,
  TwoFactorChallengeRequest,
  TwoFactorDisableRequest,
  TwoFactorEnableResponse,
  TwoFactorSetupResponse,
  TwoFactorVerifyRequest,
  WorkspaceRole,
} from '@kconnect/shared';
import type { AuthenticatedUser } from '../../../common/auth/auth-user.types';
import {
  generateOpaqueToken,
  hashOpaqueToken,
  signAccessToken,
  signMfaChallengeToken,
  verifyMfaChallengeToken,
} from '../../../common/auth/jwt-token.util';
import { AppConfigService } from '../../../common/config/app-config.service';
import { AppError } from '../../../common/errors/app-error.util';
import {
  DOMAIN_EVENTS,
  type AuditRecordEvent,
  type UserInvitedEvent,
  type UserSessionsRevokedEvent,
} from '../../../common/events/domain-events.constants';
import { MAIL_PORT, type MailPort } from '../../../common/mail/mail.port';
import { decryptSecret, encryptSecret } from '../../../common/security/encryption.util';
import {
  TENANT_LOOKUP_PORT,
  type TenantLookupPort,
} from '../../../common/tenancy/tenant-lookup.port';
import { AppSettingsService } from '../../settings';
import { isUserLocked, UsersService, type RequestAuditContext, type UserEntity } from '../../users';
import { PasswordHasherService } from '../domain/password-hasher.service';
import {
  buildOtpAuthUri,
  findMatchingRecoveryCodeHash,
  generateRecoveryCodes,
  generateTotpSecret,
  hashRecoveryCode,
  verifyTotpCode,
} from '../domain/totp.util';
import {
  PASSWORD_RESET_REPOSITORY,
  type PasswordResetRepository,
} from '../domain/password-reset.repository';
import {
  REFRESH_TOKEN_REPOSITORY,
  type RefreshTokenRepository,
} from '../domain/refresh-token.repository';

export const MAX_FAILED_LOGIN_ATTEMPTS = 5;
export const LOCKOUT_DURATION_MS = 15 * 60 * 1000;
export const INVITE_TOKEN_TTL_MS = 48 * 60 * 60 * 1000;
export const RESET_TOKEN_TTL_MS = 30 * 60 * 1000;

export interface IssuedAuthTokens {
  accessToken: string;
  refreshToken: string;
  expiresIn: number;
  user: UserEntity;
  workspaceId?: string;
  workspaceRole?: WorkspaceRole;
}

export interface MfaChallengeResult {
  mfaRequired: true;
  challengeToken: string;
}

export type LoginResult = IssuedAuthTokens | MfaChallengeResult;

export function isMfaChallengeResult(result: LoginResult): result is MfaChallengeResult {
  return 'mfaRequired' in result && result.mfaRequired === true;
}

@Injectable()
export class AuthService {
  constructor(
    private readonly usersService: UsersService,
    private readonly passwordHasher: PasswordHasherService,
    @Inject(REFRESH_TOKEN_REPOSITORY)
    private readonly refreshTokens: RefreshTokenRepository,
    @Inject(PASSWORD_RESET_REPOSITORY)
    private readonly passwordResets: PasswordResetRepository,
    @Inject(MAIL_PORT)
    private readonly mailPort: MailPort,
    private readonly config: AppConfigService,
    private readonly eventEmitter: EventEmitter2,
    @Optional()
    private readonly appSettings?: AppSettingsService,
    @Optional()
    @Inject(TENANT_LOOKUP_PORT)
    private readonly tenantLookup?: TenantLookupPort,
  ) {}

  async login(input: LoginRequest, ctx: RequestAuditContext = {}): Promise<LoginResult> {
    const now = new Date();
    const user = await this.usersService.findByEmail(input.email);

    if (!user) {
      await this.passwordHasher.simulateVerify(input.password);
      await this.emitAudit({
        actorType: 'system',
        actorId: null,
        action: 'auth.login_failed',
        entityType: 'user',
        entityId: null,
        changes: { before: null, after: { reason: 'unknown_account' } },
        ...ctx,
      });
      throw new AppError('invalid_credentials', 'Invalid email or password');
    }

    if (user.status === 'disabled') {
      await this.passwordHasher.simulateVerify(input.password);
      await this.emitAudit({
        actorType: 'user',
        actorId: user.id,
        action: 'auth.login_failed',
        entityType: 'user',
        entityId: user.id,
        changes: { before: null, after: { reason: 'account_disabled' } },
        ...ctx,
      });
      throw new AppError('account_disabled', 'Account has been disabled');
    }

    if (isUserLocked(user, now)) {
      await this.passwordHasher.simulateVerify(input.password);
      await this.emitAudit({
        actorType: 'user',
        actorId: user.id,
        action: 'auth.login_failed',
        entityType: 'user',
        entityId: user.id,
        changes: {
          before: null,
          after: {
            reason: 'account_locked',
            locked_until: user.lockedUntil?.toISOString() ?? null,
          },
        },
        ...ctx,
      });
      throw new AppError(
        'account_locked',
        'Account is temporarily locked due to too many failed login attempts',
      );
    }

    if (user.status !== 'active' || !user.passwordHash) {
      await this.passwordHasher.simulateVerify(input.password);
      await this.emitAudit({
        actorType: 'user',
        actorId: user.id,
        action: 'auth.login_failed',
        entityType: 'user',
        entityId: user.id,
        changes: { before: null, after: { reason: 'account_not_active' } },
        ...ctx,
      });
      throw new AppError('invalid_credentials', 'Invalid email or password');
    }

    const isPasswordValid = await this.passwordHasher.verify(user.passwordHash, input.password);
    if (!isPasswordValid) {
      const failure = await this.usersService.recordLoginFailure(
        user.id,
        MAX_FAILED_LOGIN_ATTEMPTS,
        LOCKOUT_DURATION_MS,
        now,
      );

      await this.emitAudit({
        actorType: 'user',
        actorId: user.id,
        action: 'auth.login_failed',
        entityType: 'user',
        entityId: user.id,
        changes: {
          before: null,
          after: {
            reason: 'invalid_password',
            failed_login_count: failure?.failedLoginCount ?? 0,
            locked: failure?.justLocked ?? false,
          },
        },
        ...ctx,
      });

      if (failure?.justLocked) {
        await this.emitAudit({
          actorType: 'system',
          actorId: null,
          action: 'auth.account_locked',
          entityType: 'user',
          entityId: user.id,
          changes: {
            before: null,
            after: {
              failed_login_count: failure.failedLoginCount,
              locked_until: failure.lockedUntil?.toISOString() ?? null,
            },
          },
          ...ctx,
        });
      }

      throw new AppError('invalid_credentials', 'Invalid email or password');
    }

    const upgradedHash = this.passwordHasher.needsRehash(user.passwordHash)
      ? await this.passwordHasher.hash(input.password)
      : undefined;

    let mfaMethod: 'totp' | 'recovery_code' | null = null;
    if (user.twoFactor.isEnabled) {
      if (!input.totp_code) {
        const challengeToken = signMfaChallengeToken({
          userId: user.id,
          secret: this.config.get('JWT_ACCESS_SECRET'),
          ttlSeconds: 300,
        });
        return {
          mfaRequired: true,
          challengeToken,
        };
      }
      mfaMethod = await this.verifySecondFactorOrFail(user, input.totp_code, now, ctx, true);
    }

    await this.usersService.recordLoginSuccess(user.id, now, upgradedHash);

    const familyId = generateOpaqueToken(16);
    const issued = await this.issueTokenPair(
      user,
      familyId,
      now,
      ctx,
      undefined,
      user.twoFactor.isEnabled ? user.platformRole : null,
    );

    if (issued.workspaceId) await this.tenantLookup?.recordWorkspaceLogin(issued.workspaceId, now);

    await this.emitAudit({
      actorType: 'user',
      actorId: user.id,
      action: 'auth.login_success',
      entityType: 'user',
      entityId: user.id,
      changes: {
        before: null,
        after: { family_id: familyId, ...(mfaMethod ? { mfa_method: mfaMethod } : {}) },
      },
      ...ctx,
    });

    return issued;
  }

  async verifyMfaChallenge(
    input: TwoFactorChallengeRequest,
    ctx: RequestAuditContext = {},
  ): Promise<IssuedAuthTokens> {
    const now = new Date();
    const { userId } = verifyMfaChallengeToken(
      input.challenge_token,
      this.config.get('JWT_ACCESS_SECRET'),
    );

    const user = await this.usersService.findById(userId);
    if (!user) {
      throw new AppError('unauthenticated', 'Invalid two-factor challenge');
    }
    if (user.status === 'disabled') {
      throw new AppError('account_disabled', 'Account has been disabled');
    }
    if (isUserLocked(user, now)) {
      throw new AppError(
        'account_locked',
        'Account is temporarily locked due to too many failed login attempts',
      );
    }
    if (user.status !== 'active' || !user.twoFactor.isEnabled) {
      throw new AppError('unauthenticated', 'Two-factor authentication is not active');
    }

    const method = await this.verifySecondFactorOrFail(user, input.code, now, ctx, true);
    await this.usersService.recordLoginSuccess(user.id, now);

    const familyId = generateOpaqueToken(16);
    const issued = await this.issueTokenPair(
      user,
      familyId,
      now,
      ctx,
      undefined,
      user.twoFactor.isEnabled ? user.platformRole : null,
    );

    if (issued.workspaceId) await this.tenantLookup?.recordWorkspaceLogin(issued.workspaceId, now);

    await this.emitAudit({
      actorType: 'user',
      actorId: user.id,
      action: 'auth.login_success',
      entityType: 'user',
      entityId: user.id,
      changes: { before: null, after: { family_id: familyId, mfa_method: method } },
      ...ctx,
    });

    return issued;
  }

  async setupTwoFactor(actor: AuthenticatedUser): Promise<TwoFactorSetupResponse> {
    const user = await this.usersService.getUserById(actor.id);
    if (user.twoFactor.isEnabled) {
      throw new AppError('business_rule_violated', 'Two-factor authentication is already enabled');
    }

    const secret = generateTotpSecret();
    const encrypted = encryptSecret(secret, this.config.get('APP_ENCRYPTION_KEY'));
    await this.usersService.updateTwoFactor(user.id, {
      isEnabled: false,
      secretEncrypted: encrypted,
      recoveryCodeHashes: [],
    });

    return {
      secret,
      otpauth_uri: buildOtpAuthUri({
        issuer: 'KConnect',
        accountName: user.email,
        secret,
      }),
    };
  }

  async verifyAndEnableTwoFactor(
    actor: AuthenticatedUser,
    input: TwoFactorVerifyRequest,
    ctx: RequestAuditContext = {},
  ): Promise<TwoFactorEnableResponse> {
    const user = await this.usersService.getUserById(actor.id);
    if (user.twoFactor.isEnabled) {
      throw new AppError('business_rule_violated', 'Two-factor authentication is already enabled');
    }
    if (!user.twoFactor.secretEncrypted) {
      throw new AppError('business_rule_violated', 'Two-factor setup has not been initiated');
    }

    const secret = decryptSecret(
      user.twoFactor.secretEncrypted,
      this.config.get('APP_ENCRYPTION_KEY'),
    );
    if (!verifyTotpCode(secret, input.code)) {
      await this.emitAudit({
        actorType: 'user',
        actorId: user.id,
        action: 'auth.2fa_failed',
        entityType: 'user',
        entityId: user.id,
        changes: { before: null, after: { phase: 'setup_verify' } },
        ...ctx,
      });
      throw new AppError('invalid_credentials', 'Invalid two-factor verification code');
    }

    const recoveryCodes = generateRecoveryCodes(8);
    const recoveryCodeHashes = recoveryCodes.map(hashRecoveryCode);
    await this.usersService.updateTwoFactor(user.id, {
      isEnabled: true,
      recoveryCodeHashes,
    });

    await this.emitAudit({
      actorType: 'user',
      actorId: user.id,
      action: 'auth.2fa_enabled',
      entityType: 'user',
      entityId: user.id,
      changes: { before: { is_enabled: false }, after: { is_enabled: true } },
      ...ctx,
    });

    return {
      enabled: true,
      recovery_codes: recoveryCodes,
    };
  }

  async disableTwoFactor(
    actor: AuthenticatedUser,
    input: TwoFactorDisableRequest,
    ctx: RequestAuditContext = {},
  ): Promise<{ disabled: true }> {
    const now = new Date();
    const user = await this.usersService.getUserById(actor.id);
    if (user.platformRole)
      throw new AppError('forbidden', 'Platform staff must use two-factor authentication');
    if (!user.twoFactor.isEnabled) {
      throw new AppError('business_rule_violated', 'Two-factor authentication is not enabled');
    }
    if (!user.passwordHash) {
      throw new AppError('invalid_credentials', 'Invalid password');
    }

    const passwordOk = await this.passwordHasher.verify(user.passwordHash, input.password);
    if (!passwordOk) {
      throw new AppError('invalid_credentials', 'Invalid password');
    }

    await this.verifySecondFactorOrFail(user, input.code, now, ctx, false);

    await this.usersService.updateTwoFactor(user.id, {
      isEnabled: false,
      secretEncrypted: null,
      recoveryCodeHashes: [],
    });

    await this.emitAudit({
      actorType: 'user',
      actorId: user.id,
      action: 'auth.2fa_disabled',
      entityType: 'user',
      entityId: user.id,
      changes: { before: { is_enabled: true }, after: { is_enabled: false } },
      ...ctx,
    });

    return { disabled: true };
  }

  async refresh(input: RefreshRequest, ctx: RequestAuditContext = {}): Promise<IssuedAuthTokens> {
    const now = new Date();
    const tokenHash = hashOpaqueToken(input.refresh_token);
    const record = await this.refreshTokens.findByTokenHash(tokenHash);

    if (!record) {
      throw new AppError('unauthenticated', 'Invalid refresh token');
    }

    if (record.usedAt !== null) {
      await this.refreshTokens.revokeFamily(record.familyId, now);
      await this.emitAudit({
        actorType: 'user',
        actorId: record.userId,
        action: 'auth.refresh_token_reused',
        entityType: 'refresh_token',
        entityId: record.familyId,
        changes: { before: null, after: { family_id: record.familyId } },
        ...ctx,
      });
      throw new AppError(
        'refresh_token_reused',
        'Refresh token reuse detected; session family revoked',
      );
    }

    if (record.revokedAt !== null) {
      throw new AppError('unauthenticated', 'Refresh token has been revoked');
    }

    if (record.expiresAt.getTime() <= now.getTime()) {
      throw new AppError('token_expired', 'Refresh token has expired');
    }

    const marked = await this.refreshTokens.markUsedAtomic(record.id, now);
    if (!marked) {
      await this.refreshTokens.revokeFamily(record.familyId, now);
      await this.emitAudit({
        actorType: 'user',
        actorId: record.userId,
        action: 'auth.refresh_token_reused',
        entityType: 'refresh_token',
        entityId: record.familyId,
        changes: { before: null, after: { family_id: record.familyId, race: true } },
        ...ctx,
      });
      throw new AppError(
        'refresh_token_reused',
        'Refresh token reuse detected; session family revoked',
      );
    }

    const user = await this.usersService.findById(record.userId);
    if (!user) {
      await this.refreshTokens.revokeFamily(record.familyId, now);
      throw new AppError('unauthenticated', 'User account not found');
    }
    if (user.status === 'disabled') {
      await this.refreshTokens.revokeFamily(record.familyId, now);
      throw new AppError('account_disabled', 'Account has been disabled');
    }
    if (user.status !== 'active') {
      await this.refreshTokens.revokeFamily(record.familyId, now);
      throw new AppError('unauthenticated', 'Account is not active');
    }

    if (user.sessionVersion !== record.sessionVersion) {
      await this.refreshTokens.revokeFamily(record.familyId, now);
      throw new AppError('unauthenticated', 'Session revoked');
    }
    return this.issueTokenPair(
      user,
      record.familyId,
      now,
      ctx,
      record.workspaceId ?? undefined,
      record.platformRole,
      record.expiresAt,
    );
  }

  async switchWorkspace(
    actor: AuthenticatedUser,
    workspaceId: string,
    ctx: RequestAuditContext = {},
  ): Promise<IssuedAuthTokens> {
    if (!this.tenantLookup) {
      throw new AppError('service_unavailable', 'Workspace switching is not enabled');
    }

    const user = await this.usersService.findById(actor.id);
    if (!user || user.status !== 'active') {
      throw new AppError('unauthenticated', 'Account is not active');
    }

    const membership = await this.tenantLookup.findActiveMembership(workspaceId, user.id);
    if (!membership || membership.workspaceStatus === 'deleted') {
      throw new AppError('forbidden', 'You are not a member of the requested workspace');
    }
    if (membership.status !== 'active') {
      throw new AppError('account_disabled', 'Your membership in this workspace is disabled');
    }

    const now = new Date();
    const active = actor.platformRole
      ? await this.refreshTokens.findActiveFamily(actor.id, actor.sid, now)
      : null;
    if (actor.platformRole && !active) throw new AppError('unauthenticated', 'Session expired');
    await this.refreshTokens.revokeFamily(actor.sid, now);
    const nextFamilyId = generateOpaqueToken(16);

    const issued = await this.issueTokenPair(
      user,
      nextFamilyId,
      now,
      ctx,
      membership.workspaceId,
      active?.platformRole,
      active?.expiresAt,
    );

    if (issued.workspaceId) await this.tenantLookup.recordWorkspaceLogin(issued.workspaceId, now);

    await this.emitAudit({
      actorType: 'user',
      actorId: user.id,
      action: 'auth.workspace_switched',
      entityType: 'workspace',
      entityId: membership.workspaceId,
      changes: {
        before: { workspace_id: actor.workspaceId ?? null },
        after: { workspace_id: membership.workspaceId, role: membership.role },
      },
      ...ctx,
    });

    return issued;
  }

  async issueSessionForUser(
    user: UserEntity,
    ctx: RequestAuditContext = {},
    explicitWorkspaceId?: string,
  ): Promise<IssuedAuthTokens> {
    const now = new Date();
    const familyId = generateOpaqueToken(16);
    return this.issueTokenPair(user, familyId, now, ctx, explicitWorkspaceId);
  }

  async logout(
    actor: AuthenticatedUser,
    input: LogoutRequest,
    ctx: RequestAuditContext = {},
  ): Promise<{ revoked: boolean }> {
    const now = new Date();
    let targetFamilyId = actor.sid;

    if (input.refresh_token) {
      const record = await this.refreshTokens.findByTokenHash(hashOpaqueToken(input.refresh_token));
      if (record && record.userId === actor.id) {
        targetFamilyId = record.familyId;
      }
    }

    await this.refreshTokens.revokeFamily(targetFamilyId, now);

    await this.emitAudit({
      actorType: 'user',
      actorId: actor.id,
      action: 'auth.logout',
      entityType: 'refresh_token',
      entityId: targetFamilyId,
      ...ctx,
    });

    return { revoked: true };
  }

  async logoutAll(
    actor: AuthenticatedUser,
    ctx: RequestAuditContext = {},
  ): Promise<{ revoked_count: number }> {
    const count = await this.refreshTokens.revokeAllForUser(actor.id, new Date());

    this.eventEmitter.emit(DOMAIN_EVENTS.USER_SESSIONS_REVOKED, {
      userId: actor.id,
      reason: 'logout_all',
    } satisfies UserSessionsRevokedEvent);

    await this.emitAudit({
      actorType: 'user',
      actorId: actor.id,
      action: 'auth.logout_all',
      entityType: 'user',
      entityId: actor.id,
      changes: { before: null, after: { revoked_count: count } },
      ...ctx,
    });

    return { revoked_count: count };
  }

  async forgotPassword(
    input: ForgotPasswordRequest,
    ctx: RequestAuditContext = {},
  ): Promise<{ accepted: true }> {
    const user = await this.usersService.findByEmail(input.email);
    if (!user || user.status !== 'active') {
      return { accepted: true };
    }

    const now = new Date();
    await this.passwordResets.invalidateUnusedForUser(user.id, 'reset', now);

    const rawToken = generateOpaqueToken(32);
    const tokenHash = hashOpaqueToken(rawToken);
    const expiresAt = new Date(now.getTime() + RESET_TOKEN_TTL_MS);

    await this.passwordResets.create({
      userId: user.id,
      tokenHash,
      type: 'reset',
      expiresAt,
    });

    const resetUrl = `${this.config.get('DASHBOARD_URL')}/reset-password?token=${encodeURIComponent(rawToken)}`;
    await this.mailPort.send({
      to: user.email,
      subject: 'Reset your KConnect password',
      text: `Hello ${user.fullName},\n\nUse this link within 30 minutes to reset your password:\n${resetUrl}\n\nIf you did not request a password reset, you can safely ignore this email.`,
    });

    await this.emitAudit({
      actorType: 'user',
      actorId: user.id,
      action: 'auth.password_reset_requested',
      entityType: 'user',
      entityId: user.id,
      ...ctx,
    });

    return { accepted: true };
  }

  async resetPassword(
    input: ResetPasswordRequest,
    ctx: RequestAuditContext = {},
  ): Promise<{ reset: true }> {
    const now = new Date();
    const record = await this.passwordResets.findByTokenHash(hashOpaqueToken(input.token));

    if (
      !record ||
      record.type !== 'reset' ||
      record.usedAt !== null ||
      record.expiresAt.getTime() <= now.getTime()
    ) {
      throw new AppError('unauthenticated', 'Password reset token is invalid or expired');
    }

    const user = await this.usersService.findById(record.userId);
    if (!user || user.status === 'disabled') {
      throw new AppError('account_disabled', 'Account has been disabled');
    }

    await this.passwordHasher.validatePolicy(input.new_password);

    const consumed = await this.passwordResets.markUsedAtomic(record.id, now);
    if (!consumed) {
      throw new AppError('unauthenticated', 'Password reset token has already been used');
    }

    const newHash = await this.passwordHasher.hash(input.new_password);
    await this.usersService.setPasswordAndActivate(user.id, newHash);
    await this.refreshTokens.revokeAllForUser(user.id, now);

    this.eventEmitter.emit(DOMAIN_EVENTS.USER_SESSIONS_REVOKED, {
      userId: user.id,
      reason: 'password_reset',
    } satisfies UserSessionsRevokedEvent);

    await this.emitAudit({
      actorType: 'user',
      actorId: user.id,
      action: 'auth.password_reset_completed',
      entityType: 'user',
      entityId: user.id,
      ...ctx,
    });

    return { reset: true };
  }

  @OnEvent(DOMAIN_EVENTS.USER_INVITED)
  async handleUserInvited(event: UserInvitedEvent): Promise<string> {
    const now = new Date();
    await this.passwordResets.invalidateUnusedForUser(event.userId, 'invite', now);

    const rawToken = generateOpaqueToken(32);
    const tokenHash = hashOpaqueToken(rawToken);
    const expiresAt = new Date(now.getTime() + INVITE_TOKEN_TTL_MS);

    await this.passwordResets.create({
      userId: event.userId,
      tokenHash,
      type: 'invite',
      expiresAt,
    });

    const inviteUrl = `${this.config.get('DASHBOARD_URL')}/accept-invite?token=${encodeURIComponent(rawToken)}`;
    await this.mailPort.send({
      to: event.email,
      subject: 'You are invited to KConnect',
      text: `Hello ${event.fullName},\n\nYou have been invited to KConnect. Activate your account within 48 hours:\n${inviteUrl}`,
    });

    return rawToken;
  }

  async acceptInvite(
    input: AcceptInviteRequest,
    ctx: RequestAuditContext = {},
  ): Promise<IssuedAuthTokens> {
    const now = new Date();
    const record = await this.passwordResets.findByTokenHash(hashOpaqueToken(input.token));

    if (
      !record ||
      record.type !== 'invite' ||
      record.usedAt !== null ||
      record.expiresAt.getTime() <= now.getTime()
    ) {
      throw new AppError('unauthenticated', 'Invite token is invalid or expired');
    }

    const existingUser = await this.usersService.findById(record.userId);
    if (!existingUser) {
      throw new AppError('user_not_found', 'Invited user not found');
    }
    if (existingUser.status === 'disabled') {
      throw new AppError('account_disabled', 'Account has been disabled');
    }

    await this.passwordHasher.validatePolicy(input.password);

    const consumed = await this.passwordResets.markUsedAtomic(record.id, now);
    if (!consumed) {
      throw new AppError('unauthenticated', 'Invite token has already been used');
    }

    const passwordHash = await this.passwordHasher.hash(input.password);
    const activated = await this.usersService.setPasswordAndActivate(
      existingUser.id,
      passwordHash,
      input.full_name,
    );
    if (!activated) {
      throw new AppError('user_not_found', 'Invited user not found');
    }

    await this.usersService.recordLoginSuccess(activated.id, now);

    const familyId = generateOpaqueToken(16);
    const issued = await this.issueTokenPair(activated, familyId, now, ctx);

    await this.emitAudit({
      actorType: 'user',
      actorId: activated.id,
      action: 'auth.invite_accepted',
      entityType: 'user',
      entityId: activated.id,
      ...ctx,
    });

    return issued;
  }

  async getMe(actor: AuthenticatedUser): Promise<{
    user: UserEntity;
    actor: AuthenticatedUser;
    twoFactorSetupRequired: boolean;
  }> {
    const user = await this.usersService.getUserById(actor.id);
    const requireAdmin2fa = this.appSettings ? await this.appSettings.isAdmin2faRequired() : false;
    const twoFactorSetupRequired =
      (Boolean(user.platformRole) || (requireAdmin2fa && user.role === 'admin')) &&
      !user.twoFactor.isEnabled;
    return { user, actor, twoFactorSetupRequired };
  }

  @OnEvent(DOMAIN_EVENTS.USER_SESSIONS_REVOKED)
  async handleUserSessionsRevoked(event: UserSessionsRevokedEvent): Promise<void> {
    await this.refreshTokens.revokeAllForUser(event.userId, new Date());
  }

  async hasPlatformSession(actor: AuthenticatedUser): Promise<boolean> {
    if (!actor.platformRole) return false;
    const record = await this.refreshTokens.findActiveFamily(actor.id, actor.sid, new Date());
    return record?.platformRole === actor.platformRole;
  }

  async revokePlatformSessions(userId: string): Promise<void> {
    await this.refreshTokens.revokeAllForUser(userId, new Date());
  }

  private async issueTokenPair(
    user: UserEntity,
    familyId: string,
    now: Date,
    ctx: RequestAuditContext,
    explicitWorkspaceId?: string,
    verifiedRole?: PlatformRole | null,
    previousExpiry?: Date,
  ): Promise<IssuedAuthTokens> {
    const configuredTtl = this.config.get('JWT_ACCESS_TTL_SECONDS');
    const refreshTtlDays = this.config.get('REFRESH_TOKEN_TTL_DAYS');
    const platformRole =
      user.twoFactor.isEnabled && verifiedRole === user.platformRole ? user.platformRole : null;
    const expiresAt = user.platformRole
      ? new Date(Math.min(previousExpiry?.getTime() ?? Infinity, now.getTime() + 8 * 3600_000))
      : new Date(now.getTime() + refreshTtlDays * 24 * 3600_000);
    const accessTtl = user.platformRole
      ? Math.min(configuredTtl, 600, Math.ceil((expiresAt.getTime() - now.getTime()) / 1000))
      : configuredTtl;

    let workspaceId: string | undefined;
    let workspaceRole: WorkspaceRole | undefined;
    if (this.tenantLookup) {
      const candidateWsId = explicitWorkspaceId ?? user.defaultWorkspaceId ?? undefined;
      const membership = candidateWsId
        ? await this.tenantLookup.findActiveMembership(candidateWsId, user.id)
        : await this.tenantLookup.findDefaultMembershipForUser(user.id);
      if (
        membership &&
        membership.status === 'active' &&
        membership.workspaceStatus !== 'deleted'
      ) {
        workspaceId = membership.workspaceId;
        workspaceRole = membership.role;
      } else if (!explicitWorkspaceId) {
        const fallback = await this.tenantLookup.findDefaultMembershipForUser(user.id);
        if (fallback && fallback.status === 'active' && fallback.workspaceStatus !== 'deleted') {
          workspaceId = fallback.workspaceId;
          workspaceRole = fallback.role;
        }
      }
    }

    const rawRefreshToken = generateOpaqueToken(32);
    const tokenHash = hashOpaqueToken(rawRefreshToken);

    await this.refreshTokens.create({
      userId: user.id,
      workspaceId: workspaceId ?? null,
      familyId,
      tokenHash,
      expiresAt,
      sessionVersion: user.sessionVersion,
      platformRole,
      userAgent: ctx.userAgent ?? null,
      ip: ctx.ip ?? null,
    });

    const accessToken = signAccessToken({
      userId: user.id,
      role: user.role,
      sid: familyId,
      sessionVersion: user.sessionVersion,
      workspaceId,
      workspaceRole,
      platformRole: platformRole ?? undefined,
      secret: this.config.get('JWT_ACCESS_SECRET'),
      ttlSeconds: accessTtl,
    });

    return {
      accessToken,
      refreshToken: rawRefreshToken,
      expiresIn: accessTtl,
      user,
      workspaceId,
      workspaceRole,
    };
  }

  private async verifySecondFactorOrFail(
    user: UserEntity,
    code: string,
    now: Date,
    ctx: RequestAuditContext,
    applyLockout: boolean,
  ): Promise<'totp' | 'recovery_code'> {
    const secret = user.twoFactor.secretEncrypted
      ? decryptSecret(user.twoFactor.secretEncrypted, this.config.get('APP_ENCRYPTION_KEY'))
      : null;

    if (secret && verifyTotpCode(secret, code, now.getTime())) {
      return 'totp';
    }

    const matchedHash = findMatchingRecoveryCodeHash(code, user.twoFactor.recoveryCodeHashes);
    if (matchedHash) {
      const consumed = await this.usersService.consumeRecoveryCodeHash(user.id, matchedHash);
      if (consumed) {
        await this.emitAudit({
          actorType: 'user',
          actorId: user.id,
          action: 'auth.2fa_recovery_used',
          entityType: 'user',
          entityId: user.id,
          changes: { before: null, after: { used: true } },
          ...ctx,
        });
        return 'recovery_code';
      }
    }

    if (applyLockout) {
      const failure = await this.usersService.recordLoginFailure(
        user.id,
        MAX_FAILED_LOGIN_ATTEMPTS,
        LOCKOUT_DURATION_MS,
        now,
      );
      if (failure?.justLocked) {
        await this.emitAudit({
          actorType: 'system',
          actorId: null,
          action: 'auth.account_locked',
          entityType: 'user',
          entityId: user.id,
          changes: {
            before: null,
            after: {
              reason: 'invalid_2fa',
              failed_login_count: failure.failedLoginCount,
              locked_until: failure.lockedUntil?.toISOString() ?? null,
            },
          },
          ...ctx,
        });
      }
    }

    await this.emitAudit({
      actorType: 'user',
      actorId: user.id,
      action: 'auth.2fa_failed',
      entityType: 'user',
      entityId: user.id,
      changes: { before: null, after: { reason: 'invalid_code' } },
      ...ctx,
    });

    throw new AppError('invalid_credentials', 'Invalid two-factor verification code');
  }

  private async emitAudit(event: AuditRecordEvent): Promise<void> {
    await this.eventEmitter.emitAsync(DOMAIN_EVENTS.AUDIT_RECORD, event);
  }
}
