import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types, trusted } from 'mongoose';
import type { KnowledgeDocumentSource, KnowledgeDocumentStatus } from '@kconnect/shared';
import type { KnowledgeDocumentEntity } from '../../domain/ai-knowledge.entity';
import type {
  CreateKnowledgeDocumentInput,
  KnowledgeDocumentRepository,
  UpdateKnowledgeDocumentPatch,
} from '../../domain/ai-knowledge.repository';
import {
  KnowledgeDocumentSchemaModel,
  type KnowledgeDocumentDoc,
} from '../schemas/knowledge-document.schema';

function toEntity(doc: KnowledgeDocumentDoc): KnowledgeDocumentEntity {
  return {
    id: doc._id.toString(),
    workspaceId: doc.workspace_id.toString(),
    title: doc.title,
    source: doc.source,
    format: doc.format,
    language: doc.language,
    body: doc.body,
    bodyHash: doc.body_hash,
    externalId: doc.external_id,
    hubDocumentId: doc.hub_document_id ?? null,
    hubJobId: doc.hub_job_id ?? null,
    status: doc.status,
    sensitivity: doc.sensitivity,
    tags: doc.tags ?? [],
    sizeBytes: doc.size_bytes,
    lastSyncedAt: doc.last_synced_at ?? null,
    error: doc.error ?? null,
    createdAt: doc.created_at,
    updatedAt: doc.updated_at,
    version: doc.version,
  };
}

@Injectable()
export class KnowledgeDocumentMongoRepository implements KnowledgeDocumentRepository {
  constructor(
    @InjectModel(KnowledgeDocumentSchemaModel.name)
    private readonly model: Model<KnowledgeDocumentDoc>,
  ) {}

  async create(input: CreateKnowledgeDocumentInput): Promise<KnowledgeDocumentEntity> {
    const doc = await this.model.create({
      workspace_id: new Types.ObjectId(input.workspaceId),
      title: input.title,
      source: input.source,
      format: input.format,
      language: input.language,
      body: input.body,
      body_hash: input.bodyHash,
      external_id: input.externalId,
      hub_document_id: null,
      hub_job_id: null,
      status: input.status ?? 'pending',
      sensitivity: input.sensitivity,
      tags: input.tags,
      size_bytes: input.sizeBytes,
      last_synced_at: null,
      error: null,
    });
    return toEntity(doc);
  }

  async findById(workspaceId: string, id: string): Promise<KnowledgeDocumentEntity | null> {
    if (!Types.ObjectId.isValid(workspaceId) || !Types.ObjectId.isValid(id)) return null;
    const doc = await this.model
      .findOne({ _id: new Types.ObjectId(id), workspace_id: new Types.ObjectId(workspaceId) })
      .exec();
    return doc ? toEntity(doc) : null;
  }

  async listByWorkspace(
    workspaceId: string,
    filter?: { status?: KnowledgeDocumentStatus; source?: KnowledgeDocumentSource },
  ): Promise<KnowledgeDocumentEntity[]> {
    if (!Types.ObjectId.isValid(workspaceId)) return [];
    const query: Record<string, unknown> = { workspace_id: new Types.ObjectId(workspaceId) };
    if (filter?.status) query.status = filter.status;
    if (filter?.source) query.source = filter.source;
    const docs = await this.model.find(query).sort({ updated_at: -1 }).exec();
    return docs.map(toEntity);
  }

  async countByWorkspace(workspaceId: string): Promise<number> {
    if (!Types.ObjectId.isValid(workspaceId)) return 0;
    return this.model.countDocuments({ workspace_id: new Types.ObjectId(workspaceId) }).exec();
  }

  async update(
    workspaceId: string,
    id: string,
    patch: UpdateKnowledgeDocumentPatch,
  ): Promise<KnowledgeDocumentEntity | null> {
    if (!Types.ObjectId.isValid(workspaceId) || !Types.ObjectId.isValid(id)) return null;
    const set: Record<string, unknown> = {};
    if (patch.title !== undefined) set.title = patch.title;
    if (patch.source !== undefined) set.source = patch.source;
    if (patch.format !== undefined) set.format = patch.format;
    if (patch.language !== undefined) set.language = patch.language;
    if (patch.body !== undefined) set.body = patch.body;
    if (patch.bodyHash !== undefined) set.body_hash = patch.bodyHash;
    if (patch.hubDocumentId !== undefined) set.hub_document_id = patch.hubDocumentId;
    if (patch.hubJobId !== undefined) set.hub_job_id = patch.hubJobId;
    if (patch.status !== undefined) set.status = patch.status;
    if (patch.sensitivity !== undefined) set.sensitivity = patch.sensitivity;
    if (patch.tags !== undefined) set.tags = patch.tags;
    if (patch.sizeBytes !== undefined) set.size_bytes = patch.sizeBytes;
    if (patch.lastSyncedAt !== undefined) set.last_synced_at = patch.lastSyncedAt;
    if (patch.error !== undefined) set.error = patch.error;

    const doc = await this.model
      .findOneAndUpdate(
        { _id: new Types.ObjectId(id), workspace_id: new Types.ObjectId(workspaceId) },
        trusted({ $set: set }),
        { returnDocument: 'after' },
      )
      .exec();
    return doc ? toEntity(doc) : null;
  }

  async delete(workspaceId: string, id: string): Promise<boolean> {
    if (!Types.ObjectId.isValid(workspaceId) || !Types.ObjectId.isValid(id)) return false;
    const res = await this.model
      .deleteOne({ _id: new Types.ObjectId(id), workspace_id: new Types.ObjectId(workspaceId) })
      .exec();
    return res.deletedCount > 0;
  }

  async markAllPendingOnDisconnect(workspaceId: string): Promise<number> {
    if (!Types.ObjectId.isValid(workspaceId)) return 0;
    const res = await this.model
      .updateMany(
        { workspace_id: new Types.ObjectId(workspaceId) },
        trusted({
          $set: { status: 'pending', hub_document_id: null, hub_job_id: null, error: null },
        }),
      )
      .exec();
    return res.modifiedCount;
  }

  async lockExcessDocumentsReadOnly(workspaceId: string, limit: number): Promise<number> {
    if (!Types.ObjectId.isValid(workspaceId) || limit < 0) return 0;
    const wsOid = new Types.ObjectId(workspaceId);
    const docs = await this.model.find({ workspace_id: wsOid }).sort({ created_at: 1 }).exec();
    const excess = docs.slice(Math.max(0, limit));
    if (excess.length === 0) return 0;
    const res = await this.model
      .updateMany(
        { _id: trusted({ $in: excess.map((d) => d._id) }), workspace_id: wsOid },
        trusted({ $set: { status: 'read_only_plan' } }),
      )
      .exec();
    return res.modifiedCount;
  }

  async restoreReadOnlyDocuments(workspaceId: string): Promise<number> {
    if (!Types.ObjectId.isValid(workspaceId)) return 0;
    const res = await this.model
      .updateMany(
        { workspace_id: new Types.ObjectId(workspaceId), status: 'read_only_plan' },
        trusted({ $set: { status: 'pending' } }),
      )
      .exec();
    return res.modifiedCount;
  }
}
