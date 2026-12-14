import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { isValidObjectId } from '../../../infrastructure/database/object-id.util';
import type {
  CreatePasswordResetInput,
  PasswordResetEntity,
  PasswordResetType,
} from '../domain/password-reset.entity';
import type { PasswordResetRepository } from '../domain/password-reset.repository';
import {
  HydratedPasswordResetDocument,
  PasswordResetDocument,
} from './schemas/password-reset.schema';

function mapPasswordReset(doc: HydratedPasswordResetDocument): PasswordResetEntity {
  return {
    id: doc._id.toHexString(),
    userId: doc.user_id.toHexString(),
    tokenHash: doc.token_hash,
    type: doc.type,
    expiresAt: doc.expires_at,
    usedAt: doc.used_at ?? null,
    createdAt: doc.created_at,
    updatedAt: doc.updated_at,
    version: doc.version,
  };
}

@Injectable()
export class PasswordResetMongoRepository implements PasswordResetRepository {
  constructor(
    @InjectModel(PasswordResetDocument.name)
    private readonly model: Model<HydratedPasswordResetDocument>,
  ) {}

  async create(input: CreatePasswordResetInput): Promise<PasswordResetEntity> {
    const doc = await this.model.create({
      user_id: new Types.ObjectId(input.userId),
      token_hash: input.tokenHash,
      type: input.type,
      expires_at: input.expiresAt,
      used_at: null,
    });
    return mapPasswordReset(doc);
  }

  async findByTokenHash(tokenHash: string): Promise<PasswordResetEntity | null> {
    const doc = await this.model.findOne({ token_hash: tokenHash }).exec();
    return doc ? mapPasswordReset(doc) : null;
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
        },
        { $set: { used_at: now } },
      )
      .exec();
    return res.modifiedCount === 1;
  }

  async invalidateUnusedForUser(
    userId: string,
    type: PasswordResetType,
    now: Date,
  ): Promise<number> {
    if (!isValidObjectId(userId)) {
      return 0;
    }
    const res = await this.model
      .updateMany(
        {
          user_id: new Types.ObjectId(userId),
          type,
          used_at: null,
        },
        { $set: { used_at: now } },
      )
      .exec();
    return res.modifiedCount;
  }
}
