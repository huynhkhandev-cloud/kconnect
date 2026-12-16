import { Inject, Injectable } from '@nestjs/common';
import type { PlatformRole } from '@kconnect/shared';
import { AppConfigService } from '../../../common/config/app-config.service';
import { AppError } from '../../../common/errors/app-error.util';
import { decryptSecret } from '../../../common/security/encryption.util';
import { AuthService, PasswordHasherService, verifyTotpCode } from '../../auth';
import {
  INVOICING_REPOSITORY,
  SepayPaymentService,
  type InvoicingRepository,
  type PaymentResolution,
} from '../../billing';
import { USER_REPOSITORY, type UserRepository } from '../../users';
import {
  PLATFORM_REPOSITORY,
  type AdminActor,
  type PlatformRepository,
} from '../domain/platform.repository';

@Injectable()
export class PlatformService {
  constructor(
    @Inject(PLATFORM_REPOSITORY) private readonly store: PlatformRepository,
    @Inject(USER_REPOSITORY) private readonly users: UserRepository,
    @Inject(INVOICING_REPOSITORY) private readonly invoices: InvoicingRepository,
    private readonly payments: SepayPaymentService,
    private readonly auth: AuthService,
    private readonly hasher: PasswordHasherService,
    private readonly config: AppConfigService,
  ) {}

  async stepUp(actor: AdminActor, sid: string, password: string, code: string) {
    const user = await this.users.findById(actor.id);
    const secret = user?.twoFactor.secretEncrypted;
    const valid = Boolean(
      user?.twoFactor.isEnabled &&
      secret &&
      user.passwordHash &&
      (await this.hasher.verify(user.passwordHash, password)) &&
      verifyTotpCode(decryptSecret(secret, this.config.get('APP_ENCRYPTION_KEY')), code),
    );
    await this.store.logRead({
      actor,
      action: valid ? 'auth.step_up' : 'auth.step_up_failed',
      targetId: actor.id,
      reason: 'Confirm privileged operation',
      input: null,
    });
    if (!valid) throw new AppError('invalid_credentials', 'Invalid credentials');
    const until = new Date(Date.now() + 5 * 60_000);
    await this.store.elevate(actor.id, sid, until);
    return { expires_at: until.toISOString() };
  }

  changeRole(actor: AdminActor, id: string, role: PlatformRole | null, reason: string) {
    if (actor.role !== 'super_admin' && actor.role !== 'system') {
      throw new AppError('forbidden', 'Only super administrators can change platform roles');
    }
    if (id === actor.id) throw new AppError('forbidden', 'Cannot change your own platform role');
    return this.store.execute(
      { actor, action: 'users.platform_role', targetId: id, reason, input: role },
      async () => {
        const target = await this.users.findById(id);
        if (!target) throw new AppError('user_not_found', 'User not found');
        if (role && (target.status !== 'active' || !target.twoFactor.isEnabled)) {
          throw new AppError(
            'business_rule_violated',
            'The user must be active and enrolled in 2FA',
          );
        }
        await this.users.update(id, { platformRole: role });
        await this.auth.revokePlatformSessions(id);
        return {
          before: { platform_role: target.platformRole },
          after: { user_id: id, platform_role: role },
        };
      },
    );
  }

  resolve(actor: AdminActor, id: string, input: PaymentResolution, reason: string) {
    return this.store.execute(
      { actor, action: 'payment_transactions.' + input.action, targetId: id, reason, input },
      async () => {
        const previous = await this.invoices.findTransactionById(id);
        if (!previous) throw new AppError('not_found', 'Transaction not found');
        const settlement = await this.payments.resolveUnmatched(id, input, actor.id, reason);
        const workspaceId =
          input.action === 'credit' ? input.workspaceId : (settlement.invoice?.workspaceId ?? null);
        return {
          before: {
            status: previous.status,
            invoice_id: previous.invoiceId,
            workspace_id: previous.workspaceId,
          },
          after: {
            ...settlement.result,
            workspace_id: workspaceId,
            amount: previous.transferAmount,
          },
          workspaceId,
          onCommit: () => this.payments.completeSettlement(settlement),
        };
      },
    );
  }
}
