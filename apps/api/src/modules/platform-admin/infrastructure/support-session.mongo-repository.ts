import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Types, trusted, type Model } from 'mongoose';
import { AppError } from '../../../common/errors/app-error.util';
import type {
  SupportSession,
  SupportSessionRepository,
} from '../domain/support-session.repository';

interface SessionRecord {
  _id: string;
  workspace_id: Types.ObjectId;
  actor_user_id: string;
  platform_role: SupportSession['role'];
  family_hash: string;
  mode: SupportSession['mode'];
  reason: string;
  ticket_ref?: string;
  version: number;
  started_at: Date;
  expires_at: Date;
  ended_at: Date | null;
}

function toSession(row: SessionRecord): SupportSession {
  return {
    id: row._id,
    workspaceId: row.workspace_id.toHexString(),
    actorId: row.actor_user_id,
    role: row.platform_role,
    familyHash: row.family_hash,
    mode: row.mode,
    reason: row.reason,
    ticketRef: row.ticket_ref,
    version: row.version,
    startedAt: row.started_at,
    expiresAt: row.expires_at,
    endedAt: row.ended_at,
  };
}

@Injectable()
export class SupportSessionMongoRepository implements SupportSessionRepository {
  constructor(@InjectModel('SupportSession') private readonly sessions: Model<SessionRecord>) {}

  async create(session: SupportSession) {
    await this.sessions.insertOne({
      _id: session.id,
      workspace_id: new Types.ObjectId(session.workspaceId),
      actor_user_id: session.actorId,
      platform_role: session.role,
      family_hash: session.familyHash,
      mode: session.mode,
      reason: session.reason,
      ticket_ref: session.ticketRef,
      version: session.version,
      started_at: session.startedAt,
      expires_at: session.expiresAt,
      ended_at: session.endedAt,
    });
  }

  async find(id: string) {
    const row = await this.sessions.findById(id).lean().exec();
    return row ? toSession(row) : null;
  }

  async rotate(previous: SupportSession, expiresAt: Date, endedAt: Date | null) {
    const row = await this.sessions
      .findOneAndUpdate(
        {
          _id: previous.id,
          version: previous.version,
          ended_at: null,
          expires_at: trusted({ $gt: new Date() }),
        },
        { $inc: { version: 1 }, $set: { expires_at: expiresAt, ended_at: endedAt } },
        { returnDocument: 'after' },
      )
      .lean()
      .exec();
    if (!row) throw new AppError('version_conflict', 'Support session changed or expired');
    return toSession(row);
  }
}
