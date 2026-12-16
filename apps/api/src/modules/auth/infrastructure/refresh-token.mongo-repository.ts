import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types, trusted } from 'mongoose';
import { isValidObjectId } from '../../../infrastructure/database/object-id.util';
import type { CreateRefreshTokenInput, RefreshTokenEntity } from '../domain/refresh-token.entity';
import type { RefreshTokenRepository } from '../domain/refresh-token.repository';
import { HydratedRefreshTokenDocument, RefreshTokenDocument } from './schemas/refresh-token.schema';

function mapRefreshToken(doc: HydratedRefreshTokenDocument): RefreshTokenEntity {
  return {
    id: doc._id.toHexString(),
    userId: doc.user_id.toHexString(),
    workspaceId: doc.workspace_id ? doc.workspace_id.toHexString() : null,
    familyId: doc.family_id,
    platformRole: doc.platform_role ?? null,
    tokenHash: doc.token_hash,
    sessionVersion: doc.session_version,
    expiresAt: doc.expires_at,
    usedAt: doc.used_at ?? null,
    revokedAt: doc.revoked_at ?? null,
    userAgent: doc.user_agent ?? null,
    ip: doc.ip ?? null,
    createdAt: doc.created_at,
    updatedAt: doc.updated_at,
    version: doc.version,
  };
}

@Injectable()
export class RefreshTokenMongoRepository implements RefreshTokenRepository {
  constructor(
    @InjectModel(RefreshTokenDocument.name)
    private readonly model: Model<HydratedRefreshTokenDocument>,
  ) {}

  async create(input: CreateRefreshTokenInput): Promise<RefreshTokenEntity> {
    const doc = await this.model.create({
      user_id: new Types.ObjectId(input.userId),
      workspace_id:
        input.workspaceId && isValidObjectId(input.workspaceId)
          ? new Types.ObjectId(input.workspaceId)
          : null,
      family_id: input.familyId,
      platform_role: input.platformRole ?? null,
      token_hash: input.tokenHash,
      session_version: input.sessionVersion,
      expires_at: input.expiresAt,
      used_at: null,
      revoked_at: null,
      user_agent: input.userAgent ?? null,
      ip: input.ip ?? null,
    });
    return mapRefreshToken(doc);
  }

  async findActiveFamily(
    userId: string,
    familyId: string,
    now: Date,
  ): Promise<RefreshTokenEntity | null> {
    if (!isValidObjectId(userId)) return null;
    const doc = await this.model
      .findOne({
        user_id: new Types.ObjectId(userId),
        family_id: familyId,
        revoked_at: null,
        used_at: null,
        expires_at: trusted({ $gt: now }),
      })
      .exec();
    return doc ? mapRefreshToken(doc) : null;
  }

  async findByTokenHash(tokenHash: string): Promise<RefreshTokenEntity | null> {
    const doc = await this.model.findOne({ token_hash: tokenHash }).exec();
    return doc ? mapRefreshToken(doc) : null;
  }

  async markUsedAtomic(id: string, now: Date): Promise<boolean> {
    if (!isValidObjectId(id)) {
      return false;
    }
    const res = await this.model
      .updateOne(
        {
          _id: new Types.ObjectId(id),
          used_at: null,
          revoked_at: null,
        },
        { $set: { used_at: now } },
      )
      .exec();
    return res.modifiedCount === 1;
  }

  async revokeFamily(familyId: string, now: Date): Promise<number> {
    const res = await this.model
      .updateMany({ family_id: familyId, revoked_at: null }, { $set: { revoked_at: now } })
      .exec();
    return res.modifiedCount;
  }

  async revokeAllForUser(userId: string, now: Date): Promise<number> {
    if (!isValidObjectId(userId)) {
      return 0;
    }
    const res = await this.model
      .updateMany(
        { user_id: new Types.ObjectId(userId), revoked_at: null },
        { $set: { revoked_at: now } },
      )
      .exec();
    return res.modifiedCount;
  }
}
