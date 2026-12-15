import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import type { TeamMemberRole } from '@kconnect/shared';
import { Model, trusted, Types } from 'mongoose';
import type { UserTeamMembership } from '../../../common/auth/auth-user.types';
import type { TeamMembershipLookupPort } from '../../../common/auth/team-membership-lookup.port';
import { AppError } from '../../../common/errors/app-error.util';
import { applySoftDeleteFilter } from '../../../infrastructure/database/base-repository.util';
import { isValidObjectId } from '../../../infrastructure/database/object-id.util';
import type {
  CreateTeamRecordInput,
  TeamEntity,
  TeamMemberEntity,
  UpdateTeamRecordInput,
} from '../domain/team.entity';
import type { TeamRepository } from '../domain/team.repository';
import { HydratedTeamDocument, TeamDocument } from './schemas/team.schema';
import { HydratedTeamMemberDocument, TeamMemberDocument } from './schemas/team-member.schema';

function isDuplicateKeyError(err: unknown): boolean {
  return (
    typeof err === 'object' &&
    err !== null &&
    'code' in err &&
    (err as { code?: unknown }).code === 11000
  );
}

function mapTeamDoc(doc: HydratedTeamDocument): TeamEntity {
  return {
    id: doc._id.toHexString(),
    name: doc.name,
    description: doc.description ?? '',
    assignmentStrategy: doc.assignment_strategy,
    isStickyAssignment: doc.is_sticky_assignment,
    noAgentBehavior: doc.no_agent_behavior,
    fallbackTeamId: doc.fallback_team_id ? doc.fallback_team_id.toHexString() : null,
    fallbackAfterMinutes: doc.fallback_after_minutes,
    allowAfterHoursAssignment: doc.allow_after_hours_assignment,
    agentUnavailablePolicy: doc.agent_unavailable_policy,
    queueNotifyAfterMinutes: doc.queue_notify_after_minutes,
    businessHoursId: doc.business_hours_id ? doc.business_hours_id.toHexString() : null,
    roundRobinCursor: {
      lastUserId: doc.round_robin_cursor?.last_user_id
        ? doc.round_robin_cursor.last_user_id.toHexString()
        : null,
      updatedAt: doc.round_robin_cursor?.updated_at ?? doc.created_at,
    },
    isActive: doc.is_active,
    deletedAt: doc.deleted_at ?? null,
    createdAt: doc.created_at,
    updatedAt: doc.updated_at,
    version: doc.version,
  };
}

function mapMemberDoc(doc: HydratedTeamMemberDocument): TeamMemberEntity {
  return {
    id: doc._id.toHexString(),
    teamId: doc.team_id.toHexString(),
    userId: doc.user_id.toHexString(),
    role: doc.role,
    createdAt: doc.created_at,
    updatedAt: doc.updated_at,
    version: doc.version,
  };
}

@Injectable()
export class TeamMongoRepository implements TeamRepository, TeamMembershipLookupPort {
  constructor(
    @InjectModel(TeamDocument.name)
    private readonly teamModel: Model<HydratedTeamDocument>,
    @InjectModel(TeamMemberDocument.name)
    private readonly memberModel: Model<HydratedTeamMemberDocument>,
  ) {}

  async create(input: CreateTeamRecordInput): Promise<TeamEntity> {
    try {
      const doc = await this.teamModel.create({
        name: input.name.trim(),
        description: input.description,
        assignment_strategy: input.assignmentStrategy,
        is_sticky_assignment: input.isStickyAssignment,
        no_agent_behavior: input.noAgentBehavior,
        fallback_team_id: input.fallbackTeamId ? new Types.ObjectId(input.fallbackTeamId) : null,
        fallback_after_minutes: input.fallbackAfterMinutes,
        allow_after_hours_assignment: input.allowAfterHoursAssignment,
        agent_unavailable_policy: input.agentUnavailablePolicy,
        queue_notify_after_minutes: input.queueNotifyAfterMinutes,
        business_hours_id: input.businessHoursId ? new Types.ObjectId(input.businessHoursId) : null,
      });
      return mapTeamDoc(doc);
    } catch (err) {
      if (isDuplicateKeyError(err)) {
        throw new AppError('duplicate_resource', 'A team with this name already exists');
      }
      throw err;
    }
  }

  async findById(id: string): Promise<TeamEntity | null> {
    if (!isValidObjectId(id)) {
      return null;
    }
    const doc = await this.teamModel
      .findOne(applySoftDeleteFilter({ _id: new Types.ObjectId(id) }))
      .exec();
    return doc ? mapTeamDoc(doc) : null;
  }

  async findAll(teamIds?: string[]): Promise<TeamEntity[]> {
    const query: Record<string, unknown> = applySoftDeleteFilter({});
    if (teamIds !== undefined) {
      const validIds = teamIds.filter(isValidObjectId).map((id) => new Types.ObjectId(id));
      if (validIds.length === 0) {
        return [];
      }
      query._id = trusted({ $in: validIds });
    }

    const docs = await this.teamModel.find(query).sort({ name: 1 }).exec();
    return docs.map(mapTeamDoc);
  }

  async update(id: string, patch: UpdateTeamRecordInput): Promise<TeamEntity | null> {
    if (!isValidObjectId(id)) {
      return null;
    }

    const $set: Record<string, unknown> = {};
    if (patch.name !== undefined) $set.name = patch.name.trim();
    if (patch.description !== undefined) $set.description = patch.description;
    if (patch.assignmentStrategy !== undefined) {
      $set.assignment_strategy = patch.assignmentStrategy;
    }
    if (patch.isStickyAssignment !== undefined) {
      $set.is_sticky_assignment = patch.isStickyAssignment;
    }
    if (patch.noAgentBehavior !== undefined) $set.no_agent_behavior = patch.noAgentBehavior;
    if (patch.fallbackTeamId !== undefined) {
      $set.fallback_team_id = patch.fallbackTeamId
        ? new Types.ObjectId(patch.fallbackTeamId)
        : null;
    }
    if (patch.fallbackAfterMinutes !== undefined) {
      $set.fallback_after_minutes = patch.fallbackAfterMinutes;
    }
    if (patch.allowAfterHoursAssignment !== undefined) {
      $set.allow_after_hours_assignment = patch.allowAfterHoursAssignment;
    }
    if (patch.agentUnavailablePolicy !== undefined) {
      $set.agent_unavailable_policy = patch.agentUnavailablePolicy;
    }
    if (patch.queueNotifyAfterMinutes !== undefined) {
      $set.queue_notify_after_minutes = patch.queueNotifyAfterMinutes;
    }
    if (patch.businessHoursId !== undefined) {
      $set.business_hours_id = patch.businessHoursId
        ? new Types.ObjectId(patch.businessHoursId)
        : null;
    }

    try {
      const doc = await this.teamModel
        .findOneAndUpdate(
          applySoftDeleteFilter({ _id: new Types.ObjectId(id) }),
          { $set },
          { returnDocument: 'after' },
        )
        .exec();
      return doc ? mapTeamDoc(doc) : null;
    } catch (err) {
      if (isDuplicateKeyError(err)) {
        throw new AppError('duplicate_resource', 'A team with this name already exists');
      }
      throw err;
    }
  }

  async softDelete(id: string, now: Date): Promise<boolean> {
    if (!isValidObjectId(id)) {
      return false;
    }
    const res = await this.teamModel
      .updateOne(applySoftDeleteFilter({ _id: new Types.ObjectId(id) }), {
        $set: { deleted_at: now, is_active: false },
      })
      .exec();
    return res.modifiedCount === 1;
  }

  async listMembers(teamId: string): Promise<TeamMemberEntity[]> {
    if (!isValidObjectId(teamId)) {
      return [];
    }
    const docs = await this.memberModel
      .find({ team_id: new Types.ObjectId(teamId) })
      .sort({ created_at: 1 })
      .exec();
    return docs.map(mapMemberDoc);
  }

  async replaceMembers(
    teamId: string,
    members: Array<{ userId: string; role: TeamMemberRole }>,
  ): Promise<TeamMemberEntity[]> {
    const teamObjectId = new Types.ObjectId(teamId);
    await this.memberModel.deleteMany({ team_id: teamObjectId }).exec();
    if (members.length === 0) {
      return [];
    }
    const created = await this.memberModel.insertMany(
      members.map((m) => ({
        team_id: teamObjectId,
        user_id: new Types.ObjectId(m.userId),
        role: m.role,
      })),
    );
    return created.map((doc) => mapMemberDoc(doc as unknown as HydratedTeamMemberDocument));
  }

  async addMember(teamId: string, userId: string, role: TeamMemberRole): Promise<TeamMemberEntity> {
    try {
      const doc = await this.memberModel.create({
        team_id: new Types.ObjectId(teamId),
        user_id: new Types.ObjectId(userId),
        role,
      });
      return mapMemberDoc(doc);
    } catch (err) {
      if (isDuplicateKeyError(err)) {
        throw new AppError('duplicate_resource', 'User is already a member of this team');
      }
      throw err;
    }
  }

  async removeMember(teamId: string, userId: string): Promise<boolean> {
    if (!isValidObjectId(teamId) || !isValidObjectId(userId)) {
      return false;
    }
    const res = await this.memberModel
      .deleteOne({
        team_id: new Types.ObjectId(teamId),
        user_id: new Types.ObjectId(userId),
      })
      .exec();
    return res.deletedCount === 1;
  }

  async findMembershipsByUserId(userId: string): Promise<UserTeamMembership[]> {
    if (!isValidObjectId(userId)) {
      return [];
    }
    const docs = await this.memberModel.find({ user_id: new Types.ObjectId(userId) }).exec();
    return docs.map((doc) => ({
      teamId: doc.team_id.toHexString(),
      role: doc.role,
    }));
  }

  async findUserIdsByTeamId(teamId: string): Promise<string[]> {
    if (!isValidObjectId(teamId)) {
      return [];
    }
    const docs = await this.memberModel
      .find({ team_id: new Types.ObjectId(teamId) })
      .select({ user_id: 1 })
      .exec();
    return docs.map((doc) => doc.user_id.toHexString());
  }

  async assignUserToTeams(userId: string, teamIds: string[]): Promise<void> {
    if (!isValidObjectId(userId) || teamIds.length === 0) {
      return;
    }
    const uniqueTeamIds = Array.from(new Set(teamIds.filter(isValidObjectId)));
    const userObjectId = new Types.ObjectId(userId);
    await Promise.all(
      uniqueTeamIds.map((teamId) =>
        this.memberModel
          .updateOne(
            { team_id: new Types.ObjectId(teamId), user_id: userObjectId },
            { $setOnInsert: { role: 'member' } },
            { upsert: true },
          )
          .exec(),
      ),
    );
  }

  async advanceRoundRobinCursor(
    teamId: string,
    previousLastUserId: string | null,
    nextLastUserId: string,
    now: Date,
  ): Promise<boolean> {
    if (!isValidObjectId(teamId) || !isValidObjectId(nextLastUserId)) {
      return false;
    }
    const expectedPrev =
      previousLastUserId && isValidObjectId(previousLastUserId)
        ? new Types.ObjectId(previousLastUserId)
        : null;
    const res = await this.teamModel
      .updateOne(
        applySoftDeleteFilter({
          _id: new Types.ObjectId(teamId),
          'round_robin_cursor.last_user_id': expectedPrev,
        }),
        {
          $set: {
            round_robin_cursor: {
              last_user_id: new Types.ObjectId(nextLastUserId),
              updated_at: now,
            },
          },
        },
      )
      .exec();
    return res.modifiedCount === 1;
  }

  async findTeamsByUserId(userId: string): Promise<TeamEntity[]> {
    if (!isValidObjectId(userId)) {
      return [];
    }
    const memberships = await this.memberModel
      .find({ user_id: new Types.ObjectId(userId) })
      .select({ team_id: 1 })
      .exec();
    const teamIds = memberships.map((m) => m.team_id);
    if (teamIds.length === 0) {
      return [];
    }
    const docs = await this.teamModel
      .find(applySoftDeleteFilter({ _id: trusted({ $in: teamIds }), is_active: true }))
      .exec();
    return docs.map(mapTeamDoc);
  }
}
