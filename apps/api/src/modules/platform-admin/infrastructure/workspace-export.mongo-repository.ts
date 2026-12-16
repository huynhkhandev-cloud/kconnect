import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Types, trusted, type Model } from 'mongoose';
import type {
  WorkspaceExport,
  WorkspaceExportRepository,
} from '../domain/workspace-export.repository';

interface ExportRecord {
  _id: Types.ObjectId;
  workspace_id: Types.ObjectId;
  requested_by: Types.ObjectId;
  status: WorkspaceExport['status'];
  archive_ids: Types.ObjectId[];
  created_at: Date;
  claimed_at?: Date;
  expires_at?: Date;
}

function toExport(doc: ExportRecord): WorkspaceExport {
  return {
    id: doc._id.toHexString(),
    workspaceId: doc.workspace_id.toHexString(),
    requestedBy: doc.requested_by.toHexString(),
    status: doc.status,
    archiveIds: doc.archive_ids.map((id) => id.toHexString()),
    createdAt: doc.created_at,
    expiresAt: doc.expires_at ?? null,
  };
}

@Injectable()
export class WorkspaceExportMongoRepository implements WorkspaceExportRepository {
  constructor(@InjectModel('WorkspaceExport') private readonly jobs: Model<ExportRecord>) {}

  async enqueue(workspaceId: string, requestedBy: string) {
    return toExport(
      await this.jobs.insertOne({
        workspace_id: new Types.ObjectId(workspaceId),
        requested_by: new Types.ObjectId(requestedBy),
        status: 'queued',
        created_at: new Date(),
      }),
    );
  }

  async find(id: string, workspaceId: string, requestedBy: string) {
    const doc = await this.jobs
      .findOne({ _id: id, workspace_id: workspaceId, requested_by: requestedBy })
      .lean();
    return doc ? toExport(doc) : null;
  }

  async claim(now: Date, staleBefore: Date) {
    // Every retry has its own GridFS id so a stale writer can only discard its own upload.
    const doc = await this.jobs
      .findOneAndUpdate(
        {
          $or: [
            { status: 'queued' },
            { status: 'running', claimed_at: trusted({ $lt: staleBefore }) },
          ],
        },
        {
          $set: { status: 'running', claimed_at: now },
          $push: { archive_ids: { $each: [new Types.ObjectId()], $position: 0 } },
        },
        { sort: { created_at: 1 }, returnDocument: 'after' },
      )
      .lean();
    return doc ? toExport(doc) : null;
  }

  async complete(id: string, archiveId: string, status: 'ready' | 'failed', expiresAt: Date) {
    const result = await this.jobs.updateOne(
      { _id: id, status: 'running', 'archive_ids.0': new Types.ObjectId(archiveId) },
      { $set: { status, expires_at: expiresAt } },
    );
    return result.modifiedCount === 1;
  }

  async expired(now: Date) {
    return (
      await this.jobs
        .find({ expires_at: trusted({ $lte: now }) })
        .sort({ expires_at: 1 })
        .limit(100)
        .lean()
    ).map(toExport);
  }

  async forWorkspace(workspaceId: string) {
    return (await this.jobs.find({ workspace_id: workspaceId }).limit(100).lean()).map(toExport);
  }

  async remove(id: string) {
    await this.jobs.deleteOne({ _id: id });
  }
}
