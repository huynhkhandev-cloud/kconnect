import { TenantContext } from '../../../common/tenancy/tenant-context.util';
import {
  WORKSPACE_AGENTS,
  type WorkspaceAgentStore,
  type AgentMembership,
} from '../../../common/tenancy/workspace-agent.port';
import { Inject, Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import type { UserAvailability } from '@kconnect/shared';
import { Model, trusted, Types } from 'mongoose';
import { AppError } from '../../../common/errors/app-error.util';
import { applySoftDeleteFilter } from '../../../infrastructure/database/base-repository.util';
import { isValidObjectId } from '../../../infrastructure/database/object-id.util';
import {
  normalizeEmail,
  type CreateUserRecordInput,
  type ListUsersFilter,
  type LoginFailureResult,
  type PaginatedUsersResult,
  type UpdateUserRecordInput,
  type UpdateUserTwoFactorInput,
  type UserEntity,
} from '../domain/user.entity';
import type { UserRepository } from '../domain/user.repository';
import { HydratedUserDocument, UserDocument } from './schemas/user.schema';
import { mapUserDocumentToEntity } from './user.mapper';

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function isDuplicateKeyError(err: unknown): boolean {
  return (
    typeof err === 'object' &&
    err !== null &&
    'code' in err &&
    (err as { code?: unknown }).code === 11000
  );
}

@Injectable()
export class UserMongoRepository implements UserRepository {
  constructor(
    @InjectModel(UserDocument.name)
    private readonly model: Model<HydratedUserDocument>,
    @Inject(WORKSPACE_AGENTS) private readonly agents: WorkspaceAgentStore,
  ) {}

  async create(input: CreateUserRecordInput): Promise<UserEntity> {
    try {
      const doc = await this.model.create({
        email: normalizeEmail(input.email),
        full_name: input.fullName.trim(),
        role: input.role,
        status: input.status ?? 'invited',
        password_hash: input.passwordHash ?? null,
        max_concurrent_tickets: input.maxConcurrentTickets ?? 5,
        locale: input.locale ?? 'vi',
        time_zone: input.timeZone ?? 'Asia/Ho_Chi_Minh',
        platform_role: input.platformRole ?? null,
        default_workspace_id:
          input.defaultWorkspaceId && isValidObjectId(input.defaultWorkspaceId)
            ? new Types.ObjectId(input.defaultWorkspaceId)
            : null,
        email_verified_at: input.emailVerifiedAt ?? null,
      });
      return mapUserDocumentToEntity(doc);
    } catch (err) {
      if (isDuplicateKeyError(err)) {
        throw new AppError('duplicate_resource', 'A user with this email already exists');
      }
      throw err;
    }
  }

  async findById(id: string): Promise<UserEntity | null> {
    if (!isValidObjectId(id)) {
      return null;
    }
    const doc = await this.model
      .findOne(applySoftDeleteFilter({ _id: new Types.ObjectId(id) }))
      .exec();
    return doc ? mapUserDocumentToEntity(doc) : null;
  }

  async findByEmail(email: string): Promise<UserEntity | null> {
    const doc = await this.model
      .findOne(applySoftDeleteFilter({ email: normalizeEmail(email) }))
      .exec();
    return doc ? mapUserDocumentToEntity(doc) : null;
  }

  async findByIds(ids: string[]): Promise<UserEntity[]> {
    const validIds = ids.filter(isValidObjectId).map((id) => new Types.ObjectId(id));
    if (validIds.length === 0) {
      return [];
    }
    const docs = await this.model
      .find(applySoftDeleteFilter({ _id: trusted({ $in: validIds }) }))
      .exec();
    return docs.map(mapUserDocumentToEntity);
  }

  async list(filter: ListUsersFilter): Promise<PaginatedUsersResult> {
    const query: Record<string, unknown> = applySoftDeleteFilter({});

    if (filter.role) {
      query.role = filter.role;
    }
    if (filter.status) {
      query.status = filter.status;
    }
    if (filter.availability) {
      query.availability = filter.availability;
    }
    if (filter.userIds !== undefined) {
      const validIds = filter.userIds.filter(isValidObjectId).map((id) => new Types.ObjectId(id));
      if (validIds.length === 0) {
        return { items: [], total: 0, page: filter.page, limit: filter.limit };
      }
      query._id = trusted({ $in: validIds });
    }
    if (filter.q && filter.q.trim().length > 0) {
      const regex = new RegExp(escapeRegExp(filter.q.trim()), 'i');
      query.$or = trusted([{ full_name: regex }, { email: regex }]);
    }

    const skip = (filter.page - 1) * filter.limit;
    const [docs, total] = await Promise.all([
      this.model
        .find(query)
        .sort({ created_at: -1, _id: -1 })
        .skip(skip)
        .limit(filter.limit)
        .exec(),
      this.model.countDocuments(query).exec(),
    ]);

    return {
      items: docs.map(mapUserDocumentToEntity),
      total,
      page: filter.page,
      limit: filter.limit,
    };
  }

  async update(id: string, patch: UpdateUserRecordInput): Promise<UserEntity | null> {
    if (!isValidObjectId(id)) {
      return null;
    }
    const updateDoc: Record<string, unknown> = {};
    if (patch.fullName !== undefined) updateDoc.full_name = patch.fullName;
    if (patch.avatarUrl !== undefined) updateDoc.avatar_url = patch.avatarUrl;
    if (patch.role !== undefined) updateDoc.role = patch.role;
    if (patch.status !== undefined) updateDoc.status = patch.status;
    if (patch.availability !== undefined) updateDoc.availability = patch.availability;
    if (patch.availabilityChangedAt !== undefined) {
      updateDoc.availability_changed_at = patch.availabilityChangedAt;
    }
    if (patch.maxConcurrentTickets !== undefined) {
      updateDoc.max_concurrent_tickets = patch.maxConcurrentTickets;
    }
    if (patch.skills !== undefined) updateDoc.skills = patch.skills;
    if (patch.languages !== undefined) updateDoc.languages = patch.languages;
    if (patch.locale !== undefined) updateDoc.locale = patch.locale;
    if (patch.timeZone !== undefined) updateDoc.time_zone = patch.timeZone;
    if (patch.failedLoginCount !== undefined) updateDoc.failed_login_count = patch.failedLoginCount;
    if (patch.lockedUntil !== undefined) updateDoc.locked_until = patch.lockedUntil;
    if (patch.sessionVersion !== undefined) updateDoc.session_version = patch.sessionVersion;
    if (patch.platformRole !== undefined) updateDoc.platform_role = patch.platformRole;
    if (patch.defaultWorkspaceId !== undefined) {
      updateDoc.default_workspace_id =
        patch.defaultWorkspaceId && isValidObjectId(patch.defaultWorkspaceId)
          ? new Types.ObjectId(patch.defaultWorkspaceId)
          : null;
    }
    if (patch.emailVerifiedAt !== undefined) updateDoc.email_verified_at = patch.emailVerifiedAt;

    const doc = await this.model
      .findOneAndUpdate(
        applySoftDeleteFilter({ _id: new Types.ObjectId(id) }),
        { $set: updateDoc },
        { returnDocument: 'after' },
      )
      .exec();

    return doc ? mapUserDocumentToEntity(doc) : null;
  }

  async recordLoginFailure(
    id: string,
    maxFailures: number,
    lockDurationMs: number,
    now: Date,
  ): Promise<LoginFailureResult | null> {
    if (!isValidObjectId(id)) {
      return null;
    }

    const updated = await this.model
      .findOneAndUpdate(
        applySoftDeleteFilter({ _id: new Types.ObjectId(id) }),
        { $inc: { failed_login_count: 1 } },
        { returnDocument: 'after' },
      )
      .exec();

    if (!updated) {
      return null;
    }

    if (updated.failed_login_count >= maxFailures) {
      const lockedUntil = new Date(now.getTime() + lockDurationMs);
      await this.model
        .updateOne(applySoftDeleteFilter({ _id: updated._id }), {
          $set: { locked_until: lockedUntil },
        })
        .exec();

      return {
        failedLoginCount: updated.failed_login_count,
        lockedUntil,
        justLocked: true,
      };
    }

    return {
      failedLoginCount: updated.failed_login_count,
      lockedUntil: updated.locked_until ?? null,
      justLocked: false,
    };
  }

  async recordLoginSuccess(id: string, now: Date, upgradedPasswordHash?: string): Promise<void> {
    if (!isValidObjectId(id)) {
      return;
    }
    const $set: Record<string, unknown> = {
      failed_login_count: 0,
      locked_until: null,
      last_login_at: now,
      last_seen_at: now,
    };
    if (upgradedPasswordHash) {
      $set.password_hash = upgradedPasswordHash;
    }
    await this.model
      .updateOne(applySoftDeleteFilter({ _id: new Types.ObjectId(id) }), { $set })
      .exec();
  }

  async setPasswordAndActivate(
    id: string,
    passwordHash: string,
    fullName?: string,
  ): Promise<UserEntity | null> {
    if (!isValidObjectId(id)) {
      return null;
    }
    const $set: Record<string, unknown> = {
      password_hash: passwordHash,
      status: 'active',
      failed_login_count: 0,
      locked_until: null,
    };
    if (fullName !== undefined && fullName.trim().length > 0) {
      $set.full_name = fullName.trim();
    }

    const doc = await this.model
      .findOneAndUpdate(
        applySoftDeleteFilter({ _id: new Types.ObjectId(id) }),
        { $set },
        { returnDocument: 'after' },
      )
      .exec();

    return doc ? mapUserDocumentToEntity(doc) : null;
  }

  private asAgent(user: UserEntity, member: AgentMembership): UserEntity {
    return {
      ...user,
      role: member.role === 'owner' ? 'admin' : member.role,
      availability: member.availability,
      openTicketCount: member.openTicketCount,
      maxConcurrentTickets: member.maxConcurrentTickets,
      lastAssignedAt: member.lastAssignedAt,
      skills: member.skills,
      languages: member.languages,
    };
  }

  private async workspaceAgents(workspaceId: string, ids?: string[], availableOnly = false) {
    const members = await this.agents.listAgents(workspaceId, ids, availableOnly);
    const users = await this.findByIds(members.map((m) => m.userId));
    const active = new Map(users.filter((u) => u.status === 'active').map((u) => [u.id, u]));
    return members.flatMap((member) => {
      const user = active.get(member.userId);
      return user ? [this.asAgent(user, member)] : [];
    });
  }

  async updateAvailability(
    id: string,
    availability: UserAvailability,
    now: Date,
  ): Promise<UserEntity | null> {
    if (!isValidObjectId(id)) {
      return null;
    }
    const workspaceId = TenantContext.get()?.workspaceId;
    if (workspaceId) {
      const user = await this.findById(id);
      if (!user) return null;
      const member = await this.agents.setAgentAvailability(workspaceId, id, availability);
      return member ? { ...this.asAgent(user, member), availabilityChangedAt: now } : null;
    }
    const doc = await this.model
      .findOneAndUpdate(
        applySoftDeleteFilter({ _id: new Types.ObjectId(id) }),
        {
          $set: {
            availability,
            availability_changed_at: now,
            last_seen_at: now,
          },
        },
        { returnDocument: 'after' },
      )
      .exec();

    return doc ? mapUserDocumentToEntity(doc) : null;
  }

  async adjustOpenTicketCount(id: string, delta: number, assignedAt?: Date): Promise<void> {
    if (!isValidObjectId(id) || delta === 0) {
      return;
    }
    const workspaceId = TenantContext.get()?.workspaceId;
    if (workspaceId) return this.agents.updateAgentLoad(workspaceId, id, { delta, assignedAt });
    const setStage: Record<string, unknown> = {
      open_ticket_count: {
        $max: [0, { $add: [{ $ifNull: ['$open_ticket_count', 0] }, delta] }],
      },
    };
    if (assignedAt && delta > 0) {
      setStage.last_assigned_at = assignedAt;
    }
    await this.model
      .updateOne(applySoftDeleteFilter({ _id: new Types.ObjectId(id) }), [{ $set: setStage }], {
        updatePipeline: true,
      })
      .exec();
  }

  async findEligibleAgents(userIds: string[]): Promise<UserEntity[]> {
    const workspaceId = TenantContext.get()?.workspaceId;
    if (workspaceId) return this.workspaceAgents(workspaceId, userIds, true);
    const validIds = userIds.filter(isValidObjectId).map((id) => new Types.ObjectId(id));
    if (validIds.length === 0) {
      return [];
    }
    const filter: Record<string, unknown> = applySoftDeleteFilter({
      _id: trusted({ $in: validIds }),
      status: 'active',
      availability: 'online',
      max_concurrent_tickets: trusted({ $gt: 0 }),
      $expr: trusted({ $lt: ['$open_ticket_count', '$max_concurrent_tickets'] }),
    });
    const docs = await this.model.find(filter).sort({ _id: 1 }).exec();
    return docs.map(mapUserDocumentToEntity);
  }

  async reserveLeastLoadedAgent(
    userIds: string[],
    now: Date,
    options?: { ignorePresenceAndCapacity?: boolean },
  ): Promise<UserEntity | null> {
    const workspaceId = TenantContext.get()?.workspaceId;
    if (workspaceId) {
      const users = (await this.findByIds(userIds)).filter((user) => user.status === 'active');
      const member = await this.agents.reserveAgent(
        workspaceId,
        users.map((user) => user.id),
        now,
        options?.ignorePresenceAndCapacity === true,
      );
      if (!member) return null;
      const user = users.find((item) => item.id === member.userId);
      return user ? this.asAgent(user, member) : null;
    }
    const validIds = userIds.filter(isValidObjectId).map((id) => new Types.ObjectId(id));
    if (validIds.length === 0) {
      return null;
    }

    const filter: Record<string, unknown> = applySoftDeleteFilter({
      _id: trusted({ $in: validIds }),
      status: 'active',
    });

    if (!options?.ignorePresenceAndCapacity) {
      filter.availability = 'online';
      filter.max_concurrent_tickets = trusted({ $gt: 0 });
      filter.$expr = trusted({ $lt: ['$open_ticket_count', '$max_concurrent_tickets'] });
    }

    const doc = await this.model
      .findOneAndUpdate(
        filter,
        {
          $inc: { open_ticket_count: 1 },
          $set: { last_assigned_at: now },
        },
        {
          sort: { open_ticket_count: 1, last_assigned_at: 1, _id: 1 },
          returnDocument: 'after',
        },
      )
      .exec();

    return doc ? mapUserDocumentToEntity(doc) : null;
  }

  async reserveSpecificAgent(userId: string, now: Date): Promise<UserEntity | null> {
    if (TenantContext.get()) return this.reserveLeastLoadedAgent([userId], now);
    if (!isValidObjectId(userId)) {
      return null;
    }
    const doc = await this.model
      .findOneAndUpdate(
        applySoftDeleteFilter({
          _id: new Types.ObjectId(userId),
          status: 'active',
          availability: 'online',
          max_concurrent_tickets: trusted({ $gt: 0 }),
          $expr: trusted({ $lt: ['$open_ticket_count', '$max_concurrent_tickets'] }),
        }),
        {
          $inc: { open_ticket_count: 1 },
          $set: { last_assigned_at: now },
        },
        { returnDocument: 'after' },
      )
      .exec();
    return doc ? mapUserDocumentToEntity(doc) : null;
  }

  async findAllActiveAgents(ids?: string[]): Promise<UserEntity[]> {
    const workspaceId = TenantContext.get()?.workspaceId;
    if (workspaceId) return this.workspaceAgents(workspaceId, ids);
    if (ids) return this.findByIds(ids);
    const docs = await this.model.find(applySoftDeleteFilter({})).exec();
    return docs.map(mapUserDocumentToEntity);
  }

  async setOpenTicketCount(id: string, count: number): Promise<void> {
    if (!isValidObjectId(id)) {
      return;
    }
    const workspaceId = TenantContext.get()?.workspaceId;
    if (workspaceId) return this.agents.updateAgentLoad(workspaceId, id, { count });
    await this.model
      .updateOne(applySoftDeleteFilter({ _id: new Types.ObjectId(id) }), {
        $set: { open_ticket_count: Math.max(0, count) },
      })
      .exec();
  }

  async updateTwoFactor(id: string, patch: UpdateUserTwoFactorInput): Promise<UserEntity | null> {
    if (!isValidObjectId(id)) {
      return null;
    }
    const $set: Record<string, unknown> = {};
    if (patch.isEnabled !== undefined) $set['two_factor.is_enabled'] = patch.isEnabled;
    if (patch.secretEncrypted !== undefined) {
      $set['two_factor.secret_encrypted'] = patch.secretEncrypted;
    }
    if (patch.recoveryCodeHashes !== undefined) {
      $set['two_factor.recovery_code_hashes'] = [...patch.recoveryCodeHashes];
    }

    const doc = await this.model
      .findOneAndUpdate(
        applySoftDeleteFilter({ _id: new Types.ObjectId(id) }),
        { $set },
        { returnDocument: 'after' },
      )
      .exec();
    return doc ? mapUserDocumentToEntity(doc) : null;
  }

  async consumeRecoveryCodeHash(id: string, hash: string): Promise<boolean> {
    if (!isValidObjectId(id)) {
      return false;
    }
    const filter: Record<string, unknown> = applySoftDeleteFilter({
      _id: new Types.ObjectId(id),
      'two_factor.is_enabled': true,
      'two_factor.recovery_code_hashes': hash,
    });
    const res = await this.model
      .updateOne(filter, {
        $pull: { 'two_factor.recovery_code_hashes': hash },
      })
      .exec();
    return res.modifiedCount > 0;
  }
}
