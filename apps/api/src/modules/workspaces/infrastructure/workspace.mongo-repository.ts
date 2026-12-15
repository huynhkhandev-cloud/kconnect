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
import type { WorkspaceRepository } from '../domain/workspace.repository';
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
    settingsVersion: doc.settings_version ?? 1,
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
export class WorkspaceMongoRepository implements WorkspaceRepository {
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
    if (patch.billingProfile !== undefined) $set.billing_profile = patch.billingProfile;
    if (patch.suspendedReason !== undefined) $set.suspended_reason = patch.suspendedReason;
    if (patch.suspendedAt !== undefined) $set.suspended_at = patch.suspendedAt;
    if (patch.deletedAt !== undefined) $set.deleted_at = patch.deletedAt;
    if (patch.purgeAfter !== undefined) $set.purge_after = patch.purgeAfter;

    const doc = await this.workspaceModel
      .findOneAndUpdate(
        { _id: new Types.ObjectId(id) },
        { $set, $inc: { settings_version: 1 } },
        { returnDocument: 'after' },
      )
      .exec();
    return doc ? mapWorkspace(doc) : null;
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
