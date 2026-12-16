import { AUDIT_LOG_REPOSITORY, type AuditLogRepository } from '../../audit';
import { TenantContext } from '../../../common/tenancy/tenant-context.util';
import { createHash, randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { InjectConnection, InjectModel } from '@nestjs/mongoose';
import { trusted, type Connection, type Model } from 'mongoose';
import { AppError } from '../../../common/errors/app-error.util';
import { PlatformScope } from '../../../common/tenancy/platform-scope.util';
import type {
  AdminAction,
  AdminChange,
  AuditFilter,
  PlatformRepository,
} from '../domain/platform.repository';

const sensitive =
  /password|secret|token|recovery|credential|authorization|api_?key|totp|encrypted|raw|cookie|private_?key/i;

function redact(value: unknown): unknown {
  if (!value || typeof value !== 'object' || value instanceof Date) return value;
  if (Array.isArray(value)) return value.map(redact);
  return Object.fromEntries(
    Object.entries(value).map(([key, field]) => [
      key,
      sensitive.test(key) ? '[REDACTED]' : redact(field),
    ]),
  );
}

function hash(value: unknown): string {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}

function entry({ actor, action, reason, targetId }: AdminAction, change: AdminChange) {
  return {
    actor_user_id: actor.id,
    platform_role: actor.role,
    action,
    target_type: action.split('.')[0],
    target_id: targetId,
    workspace_id: change.workspaceId ?? null,
    impersonation_session_id: change.supportSessionId,
    reason,
    request_id: actor.requestId,
    ip: actor.ip,
    user_agent: actor.userAgent?.slice(0, 512) ?? null,
    before: redact(change.before),
    after: redact(change.after) as Record<string, unknown>,
    created_at: new Date(),
  };
}

type AuditRecord = ReturnType<typeof entry> & { _id: string; fingerprint?: string };
type Elevation = { _id: string; user_id: string; expires_at: Date };

@Injectable()
export class PlatformMongoRepository implements PlatformRepository {
  constructor(
    @Inject(AUDIT_LOG_REPOSITORY) private readonly tenantAudit: AuditLogRepository,
    @InjectConnection() private readonly connection: Connection,
    @InjectModel('PlatformAudit') private readonly logs: Model<AuditRecord>,
    @InjectModel('PlatformElevation') private readonly elevations: Model<Elevation>,
  ) {}

  async elevate(userId: string, sid: string, until: Date): Promise<void> {
    await this.elevations.updateOne(
      { _id: hash(sid) },
      {
        $set: { user_id: userId, expires_at: until },
      },
      { upsert: true },
    );
  }

  async hasElevation(userId: string, sid: string, now: Date): Promise<boolean> {
    return Boolean(
      await this.elevations.findOne({
        _id: hash(sid),
        user_id: userId,
        expires_at: trusted({ $gt: now }),
      }),
    );
  }

  async execute(action: AdminAction, work: () => Promise<AdminChange>) {
    const { actor, reason } = action;
    if (reason.trim().length < 10) throw new AppError('validation_failed', 'A reason is required');
    const id = actor.key ? hash([actor.id, actor.key]) : randomUUID();
    const fingerprint = hash([actor.role, action.action, action.targetId, reason, action.input]);
    return PlatformScope.run({ actorUserId: actor.id, actorRole: actor.role, reason }, async () => {
      // Use the immutable audit id as the idempotency key. Mongo rolls back both
      // the change and the insert if a concurrent action wins the same key.
      const replay = (record: AuditRecord): AdminChange => {
        if (record.fingerprint !== fingerprint) {
          throw new AppError('version_conflict', 'Idempotency key was used for another request');
        }
        return { before: record.before, after: record.after };
      };
      let result: AdminChange;
      try {
        result = await this.connection.transaction(async (session) => {
          const previous = await this.logs.findById(id).session(session).lean().exec();
          if (previous) return replay(previous);
          const change = await work();
          const log = entry(action, change);
          if (change.supportSessionId && change.workspaceId) {
            const entityId = change.supportSessionId;
            if (log.after.approval_required === true)
              log.action = 'support_sessions.approval_requested';
            await TenantContext.run(
              { workspaceId: change.workspaceId, source: 'system', actorUserId: actor.id },
              () =>
                this.tenantAudit.create({
                  actorType: 'platform',
                  actorId: actor.id,
                  action: log.action,
                  entityType: 'support_session',
                  entityId,
                  requestId: actor.requestId,
                  changes: { after: { ...log.after, reason } },
                }),
            );
          }
          await this.logs.insertOne({ _id: id, fingerprint, ...log }, { session });
          return change;
        });
      } catch (error) {
        if (!(error instanceof Error && 'code' in error && error.code === 11000)) throw error;
        const previous = await this.logs.findById(id).lean().exec();
        if (!previous) throw error;
        result = replay(previous);
      }
      await result.onCommit?.();
      return result.after;
    });
  }

  async logRead(action: AdminAction): Promise<void> {
    await this.logs.insertOne({ _id: randomUUID(), ...entry(action, { before: null, after: {} }) });
  }

  async audit({ cursor, includeCursor, limit, ...filter }: AuditFilter) {
    const query: Record<string, unknown> = { ...filter };
    if (cursor) {
      const [time, id] = cursor.split('|');
      const createdAt = new Date(time!);
      query.$or = trusted([
        { created_at: trusted({ $lt: createdAt }) },
        { created_at: createdAt, _id: trusted(includeCursor ? { $lte: id } : { $lt: id }) },
      ]);
    }
    return this.logs
      .find(query)
      .select({ fingerprint: 0 })
      .sort({ created_at: -1, _id: -1 })
      .limit(limit)
      .lean()
      .exec();
  }
}
