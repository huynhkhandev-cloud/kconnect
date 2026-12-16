import {
  PLATFORM_POLICY,
  type PlatformPolicyPort,
} from '../../../common/config/platform-policy.port';
import { Inject, Injectable, Optional } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import type {
  OnboardingStatusResponse,
  SignupRequest,
  SlugAvailabilityResponse,
  VerifyEmailRequest,
  WorkspaceDto,
} from '@kconnect/shared';
import type { AuthenticatedUser } from '../../../common/auth/auth-user.types';
import { generateOpaqueToken, hashOpaqueToken } from '../../../common/auth/jwt-token.util';
import {
  ENTITLEMENT_SERVICE,
  type EntitlementServicePort,
} from '../../../common/billing/entitlement.port';
import { AppConfigService } from '../../../common/config/app-config.service';
import { AppError } from '../../../common/errors/app-error.util';
import {
  DOMAIN_EVENTS,
  type AuditRecordEvent,
} from '../../../common/events/domain-events.constants';
import { MAIL_PORT, type MailPort } from '../../../common/mail/mail.port';
import { encryptSecret } from '../../../common/security/encryption.util';
import { TenantContext } from '../../../common/tenancy/tenant-context.util';
import {
  AuthService,
  PASSWORD_RESET_REPOSITORY,
  PasswordHasherService,
  type IssuedAuthTokens,
  type PasswordResetRepository,
} from '../../auth';
import {
  CHANNEL_REPOSITORY,
  DEFAULT_WIDGET_SETTINGS,
  type ChannelRepository,
} from '../../channels';
import { CANNED_RESPONSE_REPOSITORY, type CannedResponseRepository } from '../../settings';
import { TEAM_REPOSITORY, type TeamRepository } from '../../teams';
import {
  normalizeEmail,
  USER_REPOSITORY,
  type RequestAuditContext,
  type UserRepository,
} from '../../users';
import {
  checkWorkspaceSlugFormat,
  deriveWorkspaceSlug,
  isDisposableEmail,
} from '../domain/signup-guard.util';
import { WORKSPACE_REPOSITORY, type WorkspaceRepository } from '../domain/workspace.repository';
import { presentWorkspace, WorkspacesService } from './workspaces.service';

export const EMAIL_VERIFY_TTL_MS = 24 * 60 * 60 * 1000;
export const PLATFORM_SIGNUP_POLICY_PORT = Symbol('PLATFORM_SIGNUP_POLICY_PORT');

export interface PlatformSignupPolicy {
  signupEnabled: boolean;
  signupMode: 'open' | 'invite_only' | 'closed';
  maxFreeWorkspacesPerUser: number;
  extraReservedSlugs?: string[];
  blockDisposableEmail?: boolean;
}

export interface PlatformSignupPolicyPort {
  getSignupPolicy(): Promise<PlatformSignupPolicy>;
}

export interface SignupResult {
  tokens: IssuedAuthTokens;
  workspace: WorkspaceDto;
  default_team_id: string | null;
  default_channel_id: string | null;
  email_verification_token?: string;
}

@Injectable()
export class SignupService {
  private readonly passwordHasher = new PasswordHasherService();

  constructor(
    @Inject(WORKSPACE_REPOSITORY)
    private readonly workspaces: WorkspaceRepository,
    @Inject(USER_REPOSITORY)
    private readonly users: UserRepository,
    @Inject(PASSWORD_RESET_REPOSITORY)
    private readonly tokenStore: PasswordResetRepository,
    @Inject(MAIL_PORT)
    private readonly mailPort: MailPort,
    private readonly workspacesService: WorkspacesService,
    private readonly authService: AuthService,
    private readonly config: AppConfigService,
    private readonly eventEmitter: EventEmitter2,
    @Optional()
    @Inject(TEAM_REPOSITORY)
    private readonly teams?: TeamRepository,
    @Optional()
    @Inject(CHANNEL_REPOSITORY)
    private readonly channels?: ChannelRepository,
    @Optional()
    @Inject(CANNED_RESPONSE_REPOSITORY)
    private readonly cannedResponses?: CannedResponseRepository,
    @Optional()
    @Inject(PLATFORM_SIGNUP_POLICY_PORT)
    private readonly policyPort?: PlatformSignupPolicyPort,
    @Optional()
    @Inject(ENTITLEMENT_SERVICE)
    private readonly entitlements?: EntitlementServicePort,
    @Optional() @Inject(PLATFORM_POLICY) private readonly platformPolicy?: PlatformPolicyPort,
  ) {}

  private async resolvePolicy(): Promise<PlatformSignupPolicy> {
    if (this.policyPort) {
      return this.policyPort.getSignupPolicy();
    }
    if (this.platformPolicy) {
      const policy = await this.platformPolicy.policy();
      return {
        signupEnabled: policy.feature_signup,
        signupMode: policy.signup_mode,
        maxFreeWorkspacesPerUser: policy.max_free_workspaces_per_user,
        extraReservedSlugs: policy.reserved_slugs,
        blockDisposableEmail: policy.block_disposable_email,
      };
    }
    return {
      signupEnabled: this.config.get('FEATURE_SIGNUP'),
      signupMode: this.config.get('SIGNUP_MODE'),
      maxFreeWorkspacesPerUser: this.config.get('MAX_FREE_WORKSPACES_PER_USER'),
    };
  }

  async checkSlugAvailability(rawSlug: string): Promise<SlugAvailabilityResponse> {
    const policy = await this.resolvePolicy();
    const check = checkWorkspaceSlugFormat(rawSlug, policy.extraReservedSlugs ?? []);
    if (!check.valid) {
      return { slug: check.normalized, available: false, reason: check.reason };
    }
    const existing = await this.workspaces.findWorkspaceBySlug(check.normalized);
    if (existing) {
      return { slug: check.normalized, available: false, reason: 'taken' };
    }
    return { slug: check.normalized, available: true };
  }

  async signup(input: SignupRequest, ctx: RequestAuditContext = {}): Promise<SignupResult> {
    const policy = await this.resolvePolicy();
    if (!policy.signupEnabled || policy.signupMode === 'closed') {
      throw new AppError(
        'forbidden',
        'Self-serve signups are currently closed. Please contact support for access.',
      );
    }
    if (policy.signupMode === 'invite_only') {
      throw new AppError(
        'forbidden',
        'Registration is currently invite-only. Please accept an invitation link to join.',
      );
    }

    // Anti-abuse: honeypot check
    if (input.website && input.website.trim().length > 0) {
      throw new AppError('business_rule_violated', 'Signup request rejected');
    }

    // Anti-abuse: disposable email domain check
    const email = normalizeEmail(input.email);
    if (policy.blockDisposableEmail !== false && isDisposableEmail(email)) {
      throw new AppError(
        'business_rule_violated',
        'Disposable email addresses are not permitted; please use a work or personal email',
      );
    }

    const existingUser = await this.users.findByEmail(email);
    if (existingUser) {
      throw new AppError('duplicate_resource', 'An account with this email already exists');
    }

    // Resolve and validate slug
    const candidateSlug = input.workspace_slug
      ? input.workspace_slug.trim().toLowerCase()
      : deriveWorkspaceSlug(input.workspace_name);

    const slugStatus = await this.checkSlugAvailability(candidateSlug);
    if (!slugStatus.available) {
      if (slugStatus.reason === 'taken') {
        throw new AppError('duplicate_resource', 'This workspace slug is already taken');
      }
      throw new AppError(
        'validation_failed',
        slugStatus.reason === 'reserved'
          ? 'This workspace slug is reserved; choose another'
          : 'Invalid workspace slug format',
      );
    }

    // Create global user identity
    const passwordHash = await this.passwordHasher.hash(input.password);
    const user = await this.users.create({
      email,
      fullName: input.full_name.trim(),
      role: 'admin',
      status: 'active',
      passwordHash,
      locale: input.locale ?? 'vi',
      timeZone: input.time_zone ?? 'Asia/Ho_Chi_Minh',
      emailVerifiedAt: null,
    });

    // Create Free workspace + owner membership
    const { workspace } = await this.workspacesService.createWorkspaceWithOwner({
      name: input.workspace_name.trim(),
      slug: slugStatus.slug,
      ownerUserId: user.id,
      locale: input.locale ?? 'vi',
      timeZone: input.time_zone ?? 'Asia/Ho_Chi_Minh',
    });

    await this.entitlements?.ensureFreeSubscriptionForWorkspace(workspace.id);

    // Provision starter resources (default team, web_chat channel, starter canned reply)
    let defaultTeamId: string | null = null;
    let defaultChannelId: string | null = null;

    await TenantContext.run(
      { workspaceId: workspace.id, actorUserId: user.id, workspaceRole: 'owner', source: 'system' },
      async () => {
        if (this.teams) {
          const team = await this.teams.create({
            name: `${workspace.name} Support`.slice(0, 80),
            description: 'Default support team created during onboarding',
            assignmentStrategy: 'round_robin',
            isStickyAssignment: true,
            noAgentBehavior: 'queue',
            fallbackTeamId: null,
            fallbackAfterMinutes: 5,
            allowAfterHoursAssignment: false,
            agentUnavailablePolicy: 'keep',
            queueNotifyAfterMinutes: 5,
            businessHoursId: null,
          });
          await this.teams.addMember(team.id, user.id, 'lead');
          defaultTeamId = team.id;
        }

        if (this.channels) {
          const rawIdentitySecret = generateOpaqueToken(24);
          const channel = await this.channels.create({
            name: `${workspace.name} Live Chat`.slice(0, 80),
            type: 'web_chat',
            publicToken: `ch_pub_${generateOpaqueToken(16)}`,
            identitySecretEncrypted: encryptSecret(
              rawIdentitySecret,
              this.config.get('APP_ENCRYPTION_KEY'),
            ),
            allowedOrigins: [],
            isIdentityVerificationRequired: false,
            requiresConsent: false,
            defaultTeamId,
            businessHoursId: null,
            widgetSettings: {
              ...DEFAULT_WIDGET_SETTINGS,
              locale_default: workspace.locale,
            },
            config: {},
            isActive: true,
          });
          defaultChannelId = channel.id;
        }

        if (this.cannedResponses) {
          try {
            await this.cannedResponses.create({
              shortcut: `hi-${workspace.slug.slice(0, 12)}`,
              title: 'Welcome greeting',
              content:
                'Xin chào {{contact.name}}, cảm ơn bạn đã liên hệ! Mình có thể hỗ trợ gì cho bạn?',
              scope: 'global',
              teamId: null,
              ownerId: user.id,
              ownerKey: `global:${workspace.id}`,
              isActive: true,
            });
          } catch {
            // Non-fatal if shortcut collides in single-tenant test DB
          }
        }
      },
    );

    // Issue email verification token & send email
    const rawVerifyToken = generateOpaqueToken(32);
    await this.tokenStore.create({
      userId: user.id,
      tokenHash: hashOpaqueToken(rawVerifyToken),
      type: 'verify_email',
      expiresAt: new Date(Date.now() + EMAIL_VERIFY_TTL_MS),
    });

    const verifyUrl = `${this.config.get('DASHBOARD_URL')}/onboarding?verify_token=${encodeURIComponent(rawVerifyToken)}`;
    await this.mailPort.send({
      to: user.email,
      subject: `Verify your email for ${workspace.name} on KConnect`,
      text: `Welcome ${user.fullName}!\n\nVerify your email address to unlock team invitations and public widget origins:\n${verifyUrl}`,
    });

    const tokens = await this.authService.issueSessionForUser(user, ctx, workspace.id);

    await this.emitAudit({
      actorType: 'user',
      actorId: user.id,
      action: 'workspace.signup_completed',
      entityType: 'workspace',
      entityId: workspace.id,
      changes: {
        before: null,
        after: { slug: workspace.slug, status: workspace.status },
      },
      ...ctx,
    });

    const isTestEnv = this.config.get('NODE_ENV') === 'test';
    return {
      tokens,
      workspace: presentWorkspace(workspace),
      default_team_id: defaultTeamId,
      default_channel_id: defaultChannelId,
      ...(isTestEnv ? { email_verification_token: rawVerifyToken } : {}),
    };
  }

  async verifyEmail(
    input: VerifyEmailRequest,
    ctx: RequestAuditContext = {},
  ): Promise<{ verified: true }> {
    const now = new Date();
    const record = await this.tokenStore.findByTokenHash(hashOpaqueToken(input.token));
    if (
      !record ||
      record.type !== 'verify_email' ||
      record.usedAt !== null ||
      record.expiresAt.getTime() <= now.getTime()
    ) {
      throw new AppError('unauthenticated', 'Email verification token is invalid or has expired');
    }

    const consumed = await this.tokenStore.markUsedAtomic(record.id, now);
    if (!consumed) {
      throw new AppError('unauthenticated', 'Email verification token has already been used');
    }

    await this.users.update(record.userId, { emailVerifiedAt: now });

    await this.emitAudit({
      actorType: 'user',
      actorId: record.userId,
      action: 'auth.email_verified',
      entityType: 'user',
      entityId: record.userId,
      ...ctx,
    });

    return { verified: true };
  }

  async resendVerification(
    actor: AuthenticatedUser,
    ctx: RequestAuditContext = {},
  ): Promise<{ sent: true; email_verification_token?: string }> {
    const user = await this.users.findById(actor.id);
    if (!user) {
      throw new AppError('user_not_found', 'User not found');
    }
    if (user.emailVerifiedAt !== null) {
      return { sent: true };
    }

    const now = new Date();
    await this.tokenStore.invalidateUnusedForUser(user.id, 'verify_email', now);
    const rawVerifyToken = generateOpaqueToken(32);
    await this.tokenStore.create({
      userId: user.id,
      tokenHash: hashOpaqueToken(rawVerifyToken),
      type: 'verify_email',
      expiresAt: new Date(now.getTime() + EMAIL_VERIFY_TTL_MS),
    });

    const verifyUrl = `${this.config.get('DASHBOARD_URL')}/onboarding?verify_token=${encodeURIComponent(rawVerifyToken)}`;
    await this.mailPort.send({
      to: user.email,
      subject: 'Verify your KConnect email address',
      text: `Click to verify your email address:\n${verifyUrl}`,
    });

    await this.emitAudit({
      actorType: 'user',
      actorId: user.id,
      action: 'auth.verification_resent',
      entityType: 'user',
      entityId: user.id,
      ...ctx,
    });

    const isTestEnv = this.config.get('NODE_ENV') === 'test';
    return {
      sent: true,
      ...(isTestEnv ? { email_verification_token: rawVerifyToken } : {}),
    };
  }

  async createAdditionalWorkspace(
    actor: AuthenticatedUser,
    input: { name: string; slug?: string; locale?: 'vi' | 'en'; time_zone?: string },
    ctx: RequestAuditContext = {},
  ): Promise<WorkspaceDto> {
    const policy = await this.resolvePolicy();
    const ownedCount = await this.workspaces.countWorkspacesOwnedByUser(actor.id);
    if (ownedCount >= policy.maxFreeWorkspacesPerUser) {
      throw new AppError(
        'limit_reached',
        `Maximum of ${policy.maxFreeWorkspacesPerUser} workspaces per user reached`,
      );
    }

    const candidateSlug = input.slug
      ? input.slug.trim().toLowerCase()
      : deriveWorkspaceSlug(input.name);
    const slugStatus = await this.checkSlugAvailability(candidateSlug);
    if (!slugStatus.available) {
      throw new AppError(
        slugStatus.reason === 'taken' ? 'duplicate_resource' : 'validation_failed',
        `Workspace slug is unavailable (${slugStatus.reason ?? 'invalid'})`,
      );
    }

    const { workspace } = await this.workspacesService.createWorkspaceWithOwner({
      name: input.name.trim(),
      slug: slugStatus.slug,
      ownerUserId: actor.id,
      locale: input.locale ?? 'vi',
      timeZone: input.time_zone ?? 'Asia/Ho_Chi_Minh',
    });

    await this.entitlements?.ensureFreeSubscriptionForWorkspace(workspace.id);

    await this.emitAudit({
      actorType: 'user',
      actorId: actor.id,
      action: 'workspace.created',
      entityType: 'workspace',
      entityId: workspace.id,
      changes: { before: null, after: { slug: workspace.slug } },
      ...ctx,
    });

    return presentWorkspace(workspace);
  }

  async getOnboardingStatus(actor: AuthenticatedUser): Promise<OnboardingStatusResponse> {
    const workspaceId = TenantContext.get()?.workspaceId ?? actor.workspaceId;
    if (!workspaceId) {
      throw new AppError('tenant_context_missing', 'No active workspace selected');
    }

    const [user, members, channels, canned] = await Promise.all([
      this.users.findById(actor.id),
      this.workspaces.listMembersByWorkspace(workspaceId),
      this.channels ? this.channels.findAll({ type: 'web_chat' }) : Promise.resolve([]),
      this.cannedResponses
        ? this.cannedResponses.listVisible({ allowedTeamIds: 'all', ownerUserId: actor.id })
        : Promise.resolve([]),
    ]);

    const emailVerified = Boolean(user?.emailVerifiedAt);
    const hasChannel = channels.length > 0;
    const hasTeammate = members.length > 1;
    const hasCannedReply = canned.length > 0;

    const completedSteps = [hasChannel, hasTeammate, hasCannedReply].filter(Boolean).length;

    return {
      email_verified: emailVerified,
      has_channel: hasChannel,
      has_teammate: hasTeammate,
      has_canned_reply: hasCannedReply,
      completed_steps: completedSteps,
      total_steps: 3,
      default_channel_id: channels[0]?.id ?? null,
    };
  }

  private async emitAudit(event: AuditRecordEvent): Promise<void> {
    await this.eventEmitter.emitAsync(DOMAIN_EVENTS.AUDIT_RECORD, event);
  }
}
