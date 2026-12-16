import type { UserAvailability } from '@kconnect/shared';
import type { WorkspaceAgentStore } from '../../../common/tenancy/workspace-agent.port';
import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, trusted, Types } from 'mongoose';
import { AppError } from '../../../common/errors/app-error.util';
import { isValidObjectId } from '../../../infrastructure/database/object-id.util';
import type {
  CreateWorkspaceInvitationInput,
  CreateWorkspaceMemberInput,
  CreateWorkspaceRecordInput,
  UpdateWorkspaceMemberRecordInput,
  UpdateWorkspaceRecordInput,
  WorkspaceEntity,
  WorkspaceInvitationEntity,
  WorkspaceMemberEntity,
} from '../domain/workspace.entity';
import type { WorkspaceFilter, WorkspaceRepository } from '../domain/workspace.repository';
import { HydratedWorkspaceDocument, WorkspaceDocument } from './schemas/workspace.schema';
import {
  HydratedWorkspaceInvitationDocument,
  WorkspaceInvitationDocument,
} from './schemas/workspace-invitation.schema';
import {
  HydratedWorkspaceMemberDocument,
  WorkspaceMemberDocument,
} from './schemas/workspace-member.schema';

function isDuplicateKeyError(err: unknown): boolean {
  return (
    typeof err === 'object' &&
    err !== null &&
    'code' in err &&
    (err as { code?: unknown }).code === 11000
  );
}

function mapWorkspace(doc: HydratedWorkspaceDocument): WorkspaceEntity {
  return {
    id: doc._id.toHexString(),
    name: doc.name,
    slug: doc.slug,
    status: doc.status,
    ownerUserId: doc.owner_user_id.toHexString(),
    planId: doc.plan_id ? doc.plan_id.toHexString() : null,
    subscriptionId: doc.subscription_id ? doc.subscription_id.toHexString() : null,
    locale: doc.locale,
    timeZone: doc.time_zone,
    billingProfile: {
      company_name: doc.billing_profile?.company_name ?? null,
      tax_code: doc.billing_profile?.tax_code ?? null,
      address: doc.billing_profile?.address ?? null,
      invoice_email: doc.billing_profile?.invoice_email ?? null,
    },
    storagePrefix: doc.storage_prefix,
    creditBalance: doc.credit_balance ?? 0,
    suspendedReason: doc.suspended_reason ?? null,
    suspendedAt: doc.suspended_at ?? null,
    deletedAt: doc.deleted_at ?? null,
    purgeAfter: doc.purge_after ?? null,
    lastLoginAt: doc.last_login_at ?? null,
    archivedAt: doc.archived_at ?? null,
    inactivityWarningAt: doc.inactivity_warning_at ?? null,
    inactivityReminderAt: doc.inactivity_reminder_at ?? null,
    inactivityResetAt: doc.inactivity_reset_at ?? null,
    purgeStartedAt: doc.purge_started_at ?? null,
    settingsVersion: doc.settings_version ?? 1,
    supportPolicy: doc.support_policy ?? {},
    createdAt: doc.created_at,
    updatedAt: doc.updated_at,
    version: doc.version,
  };
}

function mapMember(doc: HydratedWorkspaceMemberDocument): WorkspaceMemberEntity {
  return {
    id: doc._id.toHexString(),
    workspaceId: doc.workspace_id.toHexString(),
    userId: doc.user_id.toHexString(),
    role: doc.role,
    status: doc.status,
    availability: doc.availability,
    maxConcurrentTickets: doc.max_concurrent_tickets,
    openTicketCount: doc.open_ticket_count,
    skills: doc.skills ?? [],
    languages: doc.languages ?? [],
    lastAssignedAt: doc.last_assigned_at ?? null,
    createdAt: doc.created_at,
    updatedAt: doc.updated_at,
    version: doc.version,
  };
}

function mapInvitation(doc: HydratedWorkspaceInvitationDocument): WorkspaceInvitationEntity {
  return {
    id: doc._id.toHexString(),
    workspaceId: doc.workspace_id.toHexString(),
    email: doc.email,
    role: doc.role,
    tokenHash: doc.token_hash,
    invitedBy: doc.invited_by.toHexString(),
    expiresAt: doc.expires_at,
    acceptedAt: doc.accepted_at ?? null,
    createdAt: doc.created_at,
    updatedAt: doc.updated_at,
    version: doc.version,
  };
}

@Injectable()
export class WorkspaceMongoRepository implements WorkspaceRepository, WorkspaceAgentStore {
  constructor(
    @InjectModel(WorkspaceDocument.name)
    private readonly workspaceModel: Model<HydratedWorkspaceDocument>,
    @InjectModel(WorkspaceMemberDocument.name)
    private readonly memberModel: Model<HydratedWorkspaceMemberDocument>,
    @InjectModel(WorkspaceInvitationDocument.name)
    private readonly invitationModel: Model<HydratedWorkspaceInvitationDocument>,
  ) {}

  async createWorkspace(input: CreateWorkspaceRecordInput): Promise<WorkspaceEntity> {
    const id = new Types.ObjectId();
    try {
      const doc = await this.workspaceModel.create({
        _id: id,
        name: input.name.trim(),
        slug: input.slug.trim().toLowerCase(),
        status: input.status ?? 'active',
        owner_user_id: new Types.ObjectId(input.ownerUserId),
        plan_id:
          input.planId && isValidObjectId(input.planId) ? new Types.ObjectId(input.planId) : null,
        subscription_id: null,
        locale: input.locale ?? 'vi',
        time_zone: input.timeZone ?? 'Asia/Ho_Chi_Minh',
        storage_prefix: `ws/${id.toHexString()}/`,
      });
      return mapWorkspace(doc);
    } catch (err) {
      if (isDuplicateKeyError(err)) {
        throw new AppError('duplicate_resource', 'A workspace with this slug already exists');
      }
      throw err;
    }
  }

  async listWorkspaces(filter: WorkspaceFilter) {
    const query: Record<string, unknown> = {};
    if (filter.status) query.status = filter.status;
    if (filter.ids) query._id = trusted({ $in: filter.ids.map((id) => new Types.ObjectId(id)) });
    if (filter.q) {
      const pattern = new RegExp(filter.q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
      const matches: Record<string, unknown>[] = [{ name: pattern }, { slug: pattern }];
      if (filter.ownerId) matches.push({ owner_user_id: new Types.ObjectId(filter.ownerId) });
      if (isValidObjectId(filter.q)) matches.push({ _id: new Types.ObjectId(filter.q) });
      query.$or = trusted(matches);
    }
    const [rows, total] = await Promise.all([
      this.workspaceModel
        .find(query)
        .sort({ created_at: -1, _id: -1 })
        .skip((filter.page - 1) * filter.limit)
        .limit(filter.limit)
        .exec(),
      this.workspaceModel.countDocuments(query).exec(),
    ]);
    return { items: rows.map(mapWorkspace), total };
  }

  async findWorkspaceById(id: string): Promise<WorkspaceEntity | null> {
    if (!isValidObjectId(id)) {
      return null;
    }
    const doc = await this.workspaceModel.findById(new Types.ObjectId(id)).exec();
    return doc ? mapWorkspace(doc) : null;
  }

  async findWorkspaceBySlug(slug: string): Promise<WorkspaceEntity | null> {
    const doc = await this.workspaceModel.findOne({ slug: slug.trim().toLowerCase() }).exec();
    return doc ? mapWorkspace(doc) : null;
  }

  async countWorkspacesOwnedByUser(userId: string): Promise<number> {
    if (!isValidObjectId(userId)) {
      return 0;
    }
    return this.workspaceModel
      .countDocuments({
        owner_user_id: new Types.ObjectId(userId),
        status: trusted({ $ne: 'deleted' }),
      })
      .exec();
  }

  async updateWorkspace(
    id: string,
    patch: UpdateWorkspaceRecordInput,
  ): Promise<WorkspaceEntity | null> {
    if (!isValidObjectId(id)) {
      return null;
    }
    const $set: Record<string, unknown> = {};
    if (patch.name !== undefined) $set.name = patch.name.trim();
    if (patch.status !== undefined) $set.status = patch.status;
    if (patch.planId !== undefined) {
      $set.plan_id =
        patch.planId && isValidObjectId(patch.planId) ? new Types.ObjectId(patch.planId) : null;
    }
    if (patch.subscriptionId !== undefined) {
      $set.subscription_id =
        patch.subscriptionId && isValidObjectId(patch.subscriptionId)
          ? new Types.ObjectId(patch.subscriptionId)
          : null;
    }
    if (patch.locale !== undefined) $set.locale = patch.locale;
    if (patch.timeZone !== undefined) $set.time_zone = patch.timeZone;
    if (patch.supportPolicy !== undefined) $set.support_policy = patch.supportPolicy;
    if (patch.billingProfile !== undefined) $set.billing_profile = patch.billingProfile;
    if (patch.suspendedReason !== undefined) $set.suspended_reason = patch.suspendedReason;
    if (patch.suspendedAt !== undefined) $set.suspended_at = patch.suspendedAt;
    if (patch.deletedAt !== undefined) $set.deleted_at = patch.deletedAt;
    if (patch.purgeAfter !== undefined) $set.purge_after = patch.purgeAfter;
    if (patch.archivedAt !== undefined) $set.archived_at = patch.archivedAt;
    if (patch.inactivityWarningAt !== undefined)
      $set.inactivity_warning_at = patch.inactivityWarningAt;
    if (patch.inactivityReminderAt !== undefined)
      $set.inactivity_reminder_at = patch.inactivityReminderAt;
    if (patch.inactivityResetAt !== undefined) $set.inactivity_reset_at = patch.inactivityResetAt;

    const doc = await this.workspaceModel
      .findOneAndUpdate(
        {
          _id: new Types.ObjectId(id),
          purge_started_at: null,
          ...(patch.expectedOwnerId
            ? { owner_user_id: new Types.ObjectId(patch.expectedOwnerId) }
            : {}),
          ...(patch.expectedSettingsVersion !== undefined
            ? { settings_version: patch.expectedSettingsVersion }
            : {}),
        },
        { $set, $inc: { settings_version: 1 } },
        { returnDocument: 'after' },
      )
      .exec();
    return doc ? mapWorkspace(doc) : null;
  }

  async recordWorkspaceLogin(id: string, now: Date) {
    await this.workspaceModel.updateOne(
      { _id: new Types.ObjectId(id), status: trusted({ $ne: 'deleted' }) },
      {
        $max: { last_login_at: now },
        $set: { inactivity_warning_at: null, inactivity_reminder_at: null },
      },
    );
  }

  async *dueForPurge(now: Date) {
    const cursor = this.workspaceModel
      .find({ status: 'deleted', purge_after: trusted({ $lte: now }) })
      .select('_id')
      .cursor({ batchSize: 100 });
    for await (const row of cursor) yield row._id.toHexString();
  }

  async beginPurge(id: string, now: Date) {
    const result = await this.workspaceModel.updateOne(
      { _id: new Types.ObjectId(id), status: 'deleted', purge_after: trusted({ $lte: now }) },
      { $set: { purge_started_at: now } },
    );
    return result.matchedCount === 1;
  }

  async finishPurge(id: string, now: Date) {
    const result = await this.workspaceModel.deleteOne({
      _id: new Types.ObjectId(id),
      status: 'deleted',
      purge_after: trusted({ $lte: now }),
      purge_started_at: now,
    });
    return result.deletedCount === 1;
  }

  async *inactiveWorkspaces(cutoff: Date, warningBefore: Date) {
    const cursor = this.workspaceModel
      .find({
        status: 'active',
        created_at: trusted({ $lte: cutoff }),
        $and: [
          'last_login_at',
          'inactivity_reset_at',
          'inactivity_warning_at',
          'inactivity_reminder_at',
        ].map((key) => ({
          $or: [
            { [key]: null },
            {
              [key]: trusted({
                $lte:
                  key === 'last_login_at' || key === 'inactivity_reset_at' ? cutoff : warningBefore,
              }),
            },
          ],
        })),
      })
      .cursor({ batchSize: 100 });
    for await (const ws of cursor) yield mapWorkspace(ws);
  }

  async setStorageBytes(id: string, bytes: number, uploading: boolean) {
    const result = await this.workspaceModel.updateOne(
      {
        _id: new Types.ObjectId(id),
        ...(uploading ? { status: trusted({ $nin: ['deleted', 'suspended'] }) } : {}),
      },
      { $set: { storage_bytes: bytes }, $inc: { version: 1 } },
    );
    if (!result.matchedCount) throw new AppError('workspace_not_found', 'Workspace unavailable');
  }

  async syncSubscription(
    id: string,
    patch: { status: 'active' | 'trialing' | 'past_due'; planId?: string; subscriptionId?: string },
  ) {
    // A payment may arrive after suspension or a deletion request.
    await this.workspaceModel.updateOne(
      { _id: new Types.ObjectId(id) },
      [
        {
          $set: {
            status: {
              $cond: [{ $in: ['$status', ['suspended', 'deleted']] }, '$status', patch.status],
            },
            settings_version: { $add: [{ $ifNull: ['$settings_version', 0] }, 1] },
            ...(patch.planId ? { plan_id: new Types.ObjectId(patch.planId) } : {}),
            ...(patch.subscriptionId
              ? { subscription_id: new Types.ObjectId(patch.subscriptionId) }
              : {}),
          },
        },
      ],
      { updatePipeline: true },
    );
  }

  async adjustCreditBalance(workspaceId: string, delta: number): Promise<WorkspaceEntity | null> {
    if (!isValidObjectId(workspaceId)) {
      return null;
    }
    const doc = await this.workspaceModel
      .findOneAndUpdate(
        { _id: new Types.ObjectId(workspaceId) },
        { $inc: { credit_balance: Math.trunc(delta) } },
        { returnDocument: 'after' },
      )
      .exec();
    return doc ? mapWorkspace(doc) : null;
  }

  async createMember(input: CreateWorkspaceMemberInput): Promise<WorkspaceMemberEntity> {
    try {
      const doc = await this.memberModel.create({
        workspace_id: new Types.ObjectId(input.workspaceId),
        user_id: new Types.ObjectId(input.userId),
        role: input.role,
        status: input.status ?? 'active',
        availability: input.availability ?? 'offline',
        max_concurrent_tickets: input.maxConcurrentTickets ?? 5,
        skills: input.skills ?? [],
        languages: input.languages ?? [],
      });
      return mapMember(doc);
    } catch (err) {
      if (isDuplicateKeyError(err)) {
        throw new AppError('duplicate_resource', 'User is already a member of this workspace');
      }
      throw err;
    }
  }

  async findMemberById(
    workspaceId: string,
    memberId: string,
  ): Promise<WorkspaceMemberEntity | null> {
    if (!isValidObjectId(workspaceId) || !isValidObjectId(memberId)) {
      return null;
    }
    const doc = await this.memberModel
      .findOne({
        _id: new Types.ObjectId(memberId),
        workspace_id: new Types.ObjectId(workspaceId),
      })
      .exec();
    return doc ? mapMember(doc) : null;
  }

  private agentFilter(workspaceId: string, ids?: string[], availableOnly = false) {
    const filter: Record<string, unknown> = {
      workspace_id: new Types.ObjectId(workspaceId),
      status: 'active',
    };
    if (ids)
      filter.user_id = trusted({
        $in: ids.filter(isValidObjectId).map((id) => new Types.ObjectId(id)),
      });
    if (availableOnly) {
      filter.availability = 'online';
      filter.$expr = trusted({ $lt: ['$open_ticket_count', '$max_concurrent_tickets'] });
    }
    return filter;
  }

  async listAgents(workspaceId: string, ids?: string[], availableOnly = false) {
    const members = await this.memberModel
      .find(this.agentFilter(workspaceId, ids, availableOnly))
      .sort({ user_id: 1 })
      .exec();
    return members.map(mapMember);
  }

  async reserveAgent(workspaceId: string, ids: string[], now: Date, ignoreCapacity: boolean) {
    const member = await this.memberModel
      .findOneAndUpdate(
        this.agentFilter(workspaceId, ids, !ignoreCapacity),
        { $inc: { open_ticket_count: 1 }, $set: { last_assigned_at: now } },
        {
          sort: { open_ticket_count: 1, last_assigned_at: 1, user_id: 1 },
          returnDocument: 'after',
        },
      )
      .exec();
    return member ? mapMember(member) : null;
  }

  async setAgentAvailability(workspaceId: string, id: string, availability: UserAvailability) {
    const member = await this.memberModel
      .findOneAndUpdate(
        this.agentFilter(workspaceId, [id]),
        { $set: { availability } },
        { returnDocument: 'after' },
      )
      .exec();
    return member ? mapMember(member) : null;
  }

  async updateAgentLoad(
    workspaceId: string,
    id: string,
    patch: { count: number } | { delta: number; assignedAt?: Date },
  ) {
    const filter = {
      workspace_id: new Types.ObjectId(workspaceId),
      user_id: new Types.ObjectId(id),
    };
    const load =
      'count' in patch
        ? Math.max(0, patch.count)
        : { $max: [0, { $add: [{ $ifNull: ['$open_ticket_count', 0] }, patch.delta] }] };
    const assignedAt = 'delta' in patch && patch.delta > 0 ? patch.assignedAt : undefined;
    await this.memberModel
      .updateOne(
        filter,
        [
          {
            $set: {
              open_ticket_count: load,
              ...(assignedAt ? { last_assigned_at: assignedAt } : {}),
            },
          },
        ],
        { updatePipeline: true },
      )
      .exec();
  }

  async findMemberByWorkspaceAndUser(
    workspaceId: string,
    userId: string,
  ): Promise<WorkspaceMemberEntity | null> {
    if (!isValidObjectId(workspaceId) || !isValidObjectId(userId)) {
      return null;
    }
    const doc = await this.memberModel
      .findOne({
        workspace_id: new Types.ObjectId(workspaceId),
        user_id: new Types.ObjectId(userId),
      })
      .exec();
    return doc ? mapMember(doc) : null;
  }

  async listMembersByWorkspace(workspaceId: string): Promise<WorkspaceMemberEntity[]> {
    if (!isValidObjectId(workspaceId)) {
      return [];
    }
    const docs = await this.memberModel
      .find({ workspace_id: new Types.ObjectId(workspaceId) })
      .sort({ created_at: 1 })
      .exec();
    return docs.map(mapMember);
  }

  async listMembershipsByUser(userId: string): Promise<WorkspaceMemberEntity[]> {
    if (!isValidObjectId(userId)) {
      return [];
    }
    const docs = await this.memberModel
      .find({ user_id: new Types.ObjectId(userId) })
      .sort({ created_at: 1 })
      .exec();
    return docs.map(mapMember);
  }

  async countActiveMembers(workspaceId: string): Promise<number> {
    if (!isValidObjectId(workspaceId)) {
      return 0;
    }
    return this.memberModel
      .countDocuments({
        workspace_id: new Types.ObjectId(workspaceId),
        status: 'active',
      })
      .exec();
  }

  async updateMember(
    workspaceId: string,
    memberId: string,
    patch: UpdateWorkspaceMemberRecordInput,
  ): Promise<WorkspaceMemberEntity | null> {
    if (!isValidObjectId(workspaceId) || !isValidObjectId(memberId)) {
      return null;
    }
    const $set: Record<string, unknown> = {};
    if (patch.role !== undefined) $set.role = patch.role;
    if (patch.status !== undefined) $set.status = patch.status;
    if (patch.availability !== undefined) $set.availability = patch.availability;
    if (patch.maxConcurrentTickets !== undefined) {
      $set.max_concurrent_tickets = patch.maxConcurrentTickets;
    }
    if (patch.skills !== undefined) $set.skills = patch.skills;
    if (patch.languages !== undefined) $set.languages = patch.languages;

    const doc = await this.memberModel
      .findOneAndUpdate(
        {
          _id: new Types.ObjectId(memberId),
          workspace_id: new Types.ObjectId(workspaceId),
        },
        { $set },
        { returnDocument: 'after' },
      )
      .exec();
    return doc ? mapMember(doc) : null;
  }

  async transferOwnership(
    workspaceId: string,
    currentOwnerUserId: string,
    targetUserId: string,
  ): Promise<{ workspace: WorkspaceEntity; newOwner: WorkspaceMemberEntity }> {
    const wsOid = new Types.ObjectId(workspaceId);
    const currentOid = new Types.ObjectId(currentOwnerUserId);
    const targetOid = new Types.ObjectId(targetUserId);

    const target = await this.memberModel
      .findOne({ workspace_id: wsOid, user_id: targetOid, status: 'active' })
      .exec();
    if (!target) {
      throw new AppError('not_found', 'Target member must be an active member of this workspace');
    }

    const updatedWs = await this.workspaceModel
      .findOneAndUpdate(
        { _id: wsOid, owner_user_id: currentOid },
        { $set: { owner_user_id: targetOid } },
        { returnDocument: 'after' },
      )
      .exec();
    if (!updatedWs) {
      throw new AppError('forbidden', 'Only the current workspace owner may transfer ownership');
    }

    await this.memberModel
      .updateOne({ workspace_id: wsOid, user_id: currentOid }, { $set: { role: 'admin' } })
      .exec();

    const newOwnerDoc = await this.memberModel
      .findOneAndUpdate(
        { workspace_id: wsOid, user_id: targetOid },
        { $set: { role: 'owner' } },
        { returnDocument: 'after' },
      )
      .exec();

    if (!newOwnerDoc) {
      throw new AppError('internal_error', 'Failed to promote target member to owner');
    }

    return {
      workspace: mapWorkspace(updatedWs),
      newOwner: mapMember(newOwnerDoc),
    };
  }

  async createInvitation(
    input: CreateWorkspaceInvitationInput,
  ): Promise<WorkspaceInvitationEntity> {
    try {
      const doc = await this.invitationModel.create({
        workspace_id: new Types.ObjectId(input.workspaceId),
        email: input.email.trim().toLowerCase(),
        role: input.role,
        token_hash: input.tokenHash,
        invited_by: new Types.ObjectId(input.invitedBy),
        expires_at: input.expiresAt,
        accepted_at: null,
      });
      return mapInvitation(doc);
    } catch (err) {
      if (isDuplicateKeyError(err)) {
        throw new AppError(
          'duplicate_resource',
          'A pending invitation already exists for this email in this workspace',
        );
      }
      throw err;
    }
  }

  async findInvitationByTokenHash(tokenHash: string): Promise<WorkspaceInvitationEntity | null> {
    const doc = await this.invitationModel.findOne({ token_hash: tokenHash }).exec();
    return doc ? mapInvitation(doc) : null;
  }

  async listPendingInvitationsForEmails(emails: string[], now: Date) {
    if (!emails.length) return [];
    const docs = await this.invitationModel
      .find({
        email: trusted({ $in: emails }),
        accepted_at: null,
        expires_at: trusted({ $gt: now }),
      })
      .select('workspace_id email role expires_at')
      .lean()
      .exec();
    return docs.map((doc) => ({
      email: doc.email,
      workspaceId: doc.workspace_id.toString(),
      role: doc.role,
      expiresAt: doc.expires_at,
    }));
  }

  async listPendingInvitations(
    workspaceId: string,
    now: Date,
  ): Promise<WorkspaceInvitationEntity[]> {
    if (!isValidObjectId(workspaceId)) {
      return [];
    }
    const docs = await this.invitationModel
      .find({
        workspace_id: new Types.ObjectId(workspaceId),
        accepted_at: null,
        expires_at: trusted({ $gt: now }),
      })
      .sort({ created_at: -1 })
      .exec();
    return docs.map(mapInvitation);
  }

  async deleteInvitation(workspaceId: string, invitationId: string): Promise<boolean> {
    if (!isValidObjectId(workspaceId) || !isValidObjectId(invitationId)) {
      return false;
    }
    const res = await this.invitationModel
      .deleteOne({
        _id: new Types.ObjectId(invitationId),
        workspace_id: new Types.ObjectId(workspaceId),
      })
      .exec();
    return res.deletedCount === 1;
  }

  async markInvitationAccepted(invitationId: string, now: Date): Promise<boolean> {
    if (!isValidObjectId(invitationId)) {
      return false;
    }
    const res = await this.invitationModel
      .updateOne(
        { _id: new Types.ObjectId(invitationId), accepted_at: null },
        { $set: { accepted_at: now } },
      )
      .exec();
    return res.modifiedCount === 1;
  }
}
