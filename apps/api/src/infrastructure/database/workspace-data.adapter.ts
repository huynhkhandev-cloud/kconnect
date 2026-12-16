import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { Inject, Injectable } from '@nestjs/common';
import { InjectConnection } from '@nestjs/mongoose';
import { mongo, Types, type Connection } from 'mongoose';
import { AppError } from '../../common/errors/app-error.util';
import { STORAGE_PORT, type StoragePort } from '../../common/storage/storage.port';
import { TenantContext } from '../../common/tenancy/tenant-context.util';
import type { WorkspaceDataPort } from '../../common/tenancy/workspace-data.port';
import { TENANT_OWNED_COLLECTIONS } from './tenant-migration.util';
import { zipWorkspace, type ArchiveFile } from './workspace-archive.util';

const archiveBucket = 'workspace_archives';
const tenantCollections = [
  ...TENANT_OWNED_COLLECTIONS,
  'notification_preferences',
  'usage_buckets',
  'usage_events',
  'usage_counters',
  'subscriptions',
  'subscription_events',
  'invoices',
  'payments',
  'workspace_members',
  'workspace_invitations',
  'refresh_tokens',
  'support_sessions',
];
const excluded = new Set([
  'domain_event_outbox',
  'api_tokens',
  'webhook_endpoints',
  'webhook_deliveries',
  'app_settings',
  'support_sessions',
  'refresh_tokens',
]);
const sensitive =
  /secret|password|encrypted|token|credential|authorization|api_?key|private_?key|^raw(?:_|$)|cookie|smtp|imap|totp|storage_path|visitor_ids|recovery_code/i;

function safeJson(key: string, value: unknown) {
  return sensitive.test(key) ? undefined : value;
}

interface AttachmentFile {
  _id: Types.ObjectId;
  workspace_id: Types.ObjectId;
  storage_path: string;
  deleted_at?: Date | null;
}

@Injectable()
export class WorkspaceDataAdapter implements WorkspaceDataPort {
  constructor(
    @InjectConnection() private readonly connection: Connection,
    @Inject(STORAGE_PORT) private readonly storage: StoragePort,
  ) {}

  private get db() {
    const db = this.connection.db;
    if (!db) throw new AppError('service_unavailable', 'Workspace data is unavailable');
    return db;
  }

  private get bucket() {
    return new mongo.GridFSBucket(this.db, { bucketName: archiveBucket });
  }

  private async *attachments(workspaceId: Types.ObjectId) {
    const cursor = this.db.collection<AttachmentFile>('attachments').aggregate<AttachmentFile>(
      [
        { $match: { workspace_id: workspaceId, deleted_at: null } },
        {
          $lookup: {
            from: 'ticket_messages',
            localField: 'message_id',
            foreignField: '_id',
            as: 'notes',
            pipeline: [
              {
                $match: {
                  workspace_id: workspaceId,
                  $or: [{ type: 'note' }, { is_internal: true }],
                },
              },
              { $project: { _id: 1 } },
            ],
          },
        },
        { $match: { 'notes.0': { $exists: false } } },
        { $project: { notes: 0 } },
      ],
      { batchSize: 100 },
    );
    for await (const row of cursor) yield row;
  }

  private async *documents(collection: string, workspaceId: Types.ObjectId) {
    const filter =
      collection === 'workspaces' ? { _id: workspaceId } : { workspace_id: workspaceId };
    const visible =
      collection === 'ticket_messages' ? { is_internal: { $ne: true }, type: { $ne: 'note' } } : {};
    const cursor =
      collection === 'attachments'
        ? this.attachments(workspaceId)
        : this.db
            .collection(collection)
            .find({ ...filter, ...visible }, { projection: { config: 0, storage_path: 0 } })
            .batchSize(100);
    for await (const row of cursor) {
      yield Buffer.from(JSON.stringify(row, safeJson) + '\n');
    }
  }

  private async *files(workspaceId: Types.ObjectId): AsyncGenerator<ArchiveFile> {
    for (const collection of ['workspaces', ...tenantCollections]) {
      if (!excluded.has(collection)) {
        yield { path: collection + '.jsonl', content: this.documents(collection, workspaceId) };
      }
    }
    for await (const attachment of this.attachments(workspaceId)) {
      const path = attachment.storage_path;
      this.checkPath(path, workspaceId);
      const extension = path.match(/\.[a-z0-9]{1,10}$/i)?.[0] ?? '';
      yield {
        path: 'files/' + attachment._id.toHexString() + extension,
        content: await this.storage.get(path),
      };
    }
  }

  private checkPath(path: string, workspaceId: Types.ObjectId) {
    const relative = path.startsWith(workspaceId.toHexString() + '/') ? path.slice(25) : path;
    if (!/^\d{4}\/\d{2}\/[a-zA-Z0-9_-]+\.[a-zA-Z0-9]{1,10}$/.test(relative)) {
      throw new AppError('not_found', 'Invalid workspace attachment path');
    }
  }

  async purge(now: Date) {
    const tenant = TenantContext.require();
    if (tenant.source !== 'job') throw new AppError('forbidden', 'Purge requires a workspace job');
    const workspace_id = new Types.ObjectId(tenant.workspaceId);
    const due = await this.db.collection('workspaces').findOne({
      _id: workspace_id,
      status: 'deleted',
      purge_after: { $type: 'date', $lte: now },
      purge_started_at: { $type: 'date' },
    });
    if (!due) throw new AppError('version_conflict', 'Workspace is not due for purge');
    if (!this.storage.purgeWorkspaceFiles)
      throw new AppError('service_unavailable', 'Storage cleanup unavailable');

    // Delete objects before their records. A failed storage operation leaves enough state to retry.
    const attachments = this.db.collection<AttachmentFile>('attachments');
    const cursor = attachments.find({ workspace_id }).batchSize(100);
    for await (const attachment of cursor) {
      this.checkPath(attachment.storage_path, workspace_id);
      await this.storage.delete(attachment.storage_path);
    }
    await this.storage.purgeWorkspaceFiles();
    const files = this.db
      .collection(archiveBucket + '.files')
      .find({ 'metadata.workspace_id': workspace_id });
    for await (const file of files) await this.deleteArchive(file._id.toHexString());

    for (const name of tenantCollections) {
      const collection = this.db.collection(name);
      for (;;) {
        const rows = await collection
          .find({ workspace_id }, { projection: { _id: 1 } })
          .limit(250)
          .toArray();
        if (rows.length === 0) break;
        await collection.deleteMany({ workspace_id, _id: { $in: rows.map((row) => row._id) } });
      }
    }
    const prefix = new RegExp('^ws:' + workspace_id.toHexString() + ':');
    for (const name of ['counters', 'job_locks']) {
      await this.db.collection<{ _id: string }>(name).deleteMany({ _id: prefix });
    }
    await this.db
      .collection('users')
      .updateMany({ default_workspace_id: workspace_id }, { $set: { default_workspace_id: null } });
  }

  async buildArchive(exportId: string) {
    const workspaceId = new Types.ObjectId(TenantContext.requireWorkspaceId());
    const id = new Types.ObjectId(exportId);
    const file = this.bucket.openUploadStreamWithId(
      id,
      'workspace-' + workspaceId.toHexString() + '.zip',
      { metadata: { workspace_id: workspaceId } },
    );
    await pipeline(Readable.from(zipWorkspace(this.files(workspaceId))), file);
  }

  downloadArchive(exportId: string) {
    TenantContext.requireWorkspaceId();
    return this.bucket.openDownloadStream(new Types.ObjectId(exportId));
  }

  async deleteArchive(exportId: string) {
    const id = new Types.ObjectId(exportId);
    // Include partial uploads from interrupted workers without a GridFS file entry.
    await this.db.collection(archiveBucket + '.files').deleteOne({ _id: id });
    await this.db.collection(archiveBucket + '.chunks').deleteMany({ files_id: id });
  }
}
