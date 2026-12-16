import { Inject, Injectable } from '@nestjs/common';
import type { AuthenticatedUser } from '../../../common/auth/auth-user.types';
import { AppError } from '../../../common/errors/app-error.util';
import { MAIL_PORT, type MailPort } from '../../../common/mail/mail.port';
import { USER_REPOSITORY, type UserRepository } from '../../users';
import {
  WORKSPACE_REPOSITORY,
  type WorkspaceEntity,
  type WorkspaceRepository,
} from '../../workspaces';
import type { SupportSession } from '../domain/support-session.repository';

interface PolicyUpdate {
  notify_owner_on_support_access?: boolean | null;
  support_access_requires_approval?: boolean;
  allow_support_to_reply?: boolean;
  approve_actor_id?: string | null;
}

function present(ws: WorkspaceEntity) {
  const policy = ws.supportPolicy;
  const valid =
    policy?.approved_by === ws.ownerUserId &&
    !!policy.approved_until &&
    policy.approved_until.getTime() > Date.now();
  return {
    notify_owner_on_support_access: policy?.notify_owner_on_support_access ?? null,
    support_access_requires_approval: policy?.support_access_requires_approval ?? false,
    allow_support_to_reply: policy?.allow_support_to_reply ?? false,
    approved_actor_id: valid ? policy.approved_actor_id : null,
    approved_until: valid ? policy.approved_until : null,
  };
}

@Injectable()
export class SupportPolicyService {
  constructor(
    @Inject(WORKSPACE_REPOSITORY) private readonly workspaces: WorkspaceRepository,
    @Inject(USER_REPOSITORY) private readonly users: UserRepository,
    @Inject(MAIL_PORT) private readonly mail: MailPort,
  ) {}

  private async ownedWorkspace(user: AuthenticatedUser) {
    const ws =
      user.workspaceId &&
      user.workspaceRole === 'owner' &&
      !user.impersonatedBy &&
      user.authType !== 'api_token'
        ? await this.workspaces.findWorkspaceById(user.workspaceId)
        : null;
    if (!ws || ws.ownerUserId !== user.id)
      throw new AppError('forbidden', 'Workspace owner required');
    return ws;
  }

  async read(user: AuthenticatedUser) {
    return present(await this.ownedWorkspace(user));
  }

  async update(user: AuthenticatedUser, patch: PolicyUpdate) {
    const ws = await this.ownedWorkspace(user);
    const { approve_actor_id, ...settings } = patch;
    const policy = { ...ws.supportPolicy, ...settings };
    if (approve_actor_id) {
      const staff = await this.users.findById(approve_actor_id);
      if (
        !policy.support_access_requires_approval ||
        !staff?.twoFactor.isEnabled ||
        staff.status !== 'active' ||
        (staff.platformRole !== 'support' && staff.platformRole !== 'super_admin')
      ) {
        throw new AppError(
          'validation_failed',
          'A current support staff account and approval policy are required',
        );
      }
      policy.approved_actor_id = staff.id;
      policy.approved_by = user.id;
      policy.approved_until = new Date(Date.now() + 60 * 60000);
    } else if (approve_actor_id === null || !policy.support_access_requires_approval) {
      policy.approved_actor_id = null;
      policy.approved_by = null;
      policy.approved_until = null;
    }
    const updated = await this.workspaces.updateWorkspace(ws.id, {
      supportPolicy: policy,
      expectedOwnerId: user.id,
      expectedSettingsVersion: ws.settingsVersion,
    });
    if (!updated)
      throw new AppError('version_conflict', 'Workspace changed, refresh support settings');
    return present(updated);
  }

  permits(ws: WorkspaceEntity, session: SupportSession) {
    const settings = present(ws);
    return (
      session.mode === 'read_only' ||
      !settings.support_access_requires_approval ||
      settings.approved_actor_id === session.actorId
    );
  }

  async notify(ws: WorkspaceEntity, session: SupportSession, approvalRequired: boolean) {
    const notify = ws.supportPolicy?.notify_owner_on_support_access ?? session.mode === 'elevated';
    if (!approvalRequired && !notify) return;
    const owner = await this.users.findById(ws.ownerUserId);
    if (!owner) return;
    const action = approvalRequired ? 'requested elevated access to' : 'accessed';
    await this.mail.send({
      to: owner.email,
      subject: approvalRequired
        ? 'KConnect Support approval requested'
        : 'KConnect Support workspace access',
      text: [
        'KConnect Support ' + action + ' ' + ws.name + ' (' + session.mode + ').',
        session.reason,
        'Review this request in Settings → Audit.',
      ].join('\n'),
    });
  }
}
