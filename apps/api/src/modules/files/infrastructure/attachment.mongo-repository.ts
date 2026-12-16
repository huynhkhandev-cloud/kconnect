import { AppError } from '../../../common/errors/app-error.util';
import { WORKSPACE_REPOSITORY, type WorkspaceRepository } from '../../workspaces';
import { TenantContext } from '../../../common/tenancy/tenant-context.util';
import { AppConfigService } from '../../../common/config/app-config.service';
import { Inject, Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import type { AttachmentUploaderType } from '@kconnect/shared';
import { Model, Types, trusted } from 'mongoose';
import type { AttachmentEntity } from '../domain/attachment.entity';
import type { AttachmentRepository, CreateAttachmentData } from '../domain/attachment.repository';
import { Attachment, type AttachmentDocument } from './attachment.schema';

type AttachmentLean = Attachment & { _id: Types.ObjectId };

function toEntity(doc: AttachmentLean): AttachmentEntity {
  return {
    id: doc._id.toHexString(),
    ticketId: doc.ticket_id ? doc.ticket_id.toHexString() : null,
    messageId: doc.message_id ? doc.message_id.toHexString() : null,
    originalName: doc.original_name,
    storedName: doc.stored_name,
    mimeType: doc.mime_type,
    sizeBytes: doc.size_bytes,
    storageDriver: doc.storage_driver,
    storagePath: doc.storage_path,
    sha256: doc.sha256,
    uploadedByType: doc.uploaded_by_type,
    uploadedById: doc.uploaded_by_id.toHexString(),
    isScanned: doc.is_scanned,
    deletedAt: doc.deleted_at ?? null,
    createdAt: doc.created_at,
    updatedAt: doc.updated_at,
  };
}

@Injectable()
export class AttachmentMongoRepository implements AttachmentRepository {
  constructor(
    @InjectModel(Attachment.name)
    private readonly model: Model<AttachmentDocument>,
    private readonly config: AppConfigService,
    @Inject(WORKSPACE_REPOSITORY) private readonly workspaces: WorkspaceRepository,
  ) {}

  private scope() {
    if (TenantContext.isPlatformScopeActive()) return {};
    const id = TenantContext.get()?.workspaceId;
    if (!id && this.config.get('FEATURE_MULTI_TENANT')) TenantContext.requireWorkspaceId();
    return { workspace_id: id ? new Types.ObjectId(id) : null };
  }

  private changeUsage<T>(work: () => Promise<T>, upload?: CreateAttachmentData): Promise<T> {
    const workspaceId = TenantContext.get()?.workspaceId;
    if (!workspaceId) return work();
    // Touch the same workspace row in every transaction. Mongo retries concurrent
    // writers against a fresh snapshot, including files uploaded before counters existed.
    return this.model.db.transaction(async () => {
      const result = await work();
      if (!result) return result;
      const [row] = await this.model
        .aggregate<{ bytes: number }>([
          { $match: { workspace_id: new Types.ObjectId(workspaceId), deleted_at: null } },
          { $group: { _id: null, bytes: { $sum: { $ifNull: ['$size_bytes', '$size'] } } } },
        ])
        .exec();
      const bytes = row?.bytes ?? 0;
      const limit = upload?.storageLimitMb;
      if (upload && limit !== undefined && bytes > limit * 1048576) {
        throw new AppError('limit_reached', 'Workspace storage capacity exceeded', {
          feature: 'storage_mb',
          limit,
          current: (bytes - upload.sizeBytes) / 1048576,
          upgrade_url: '/settings/billing',
        });
      }
      await this.workspaces.setStorageBytes(workspaceId, bytes, Boolean(upload));
      return result;
    });
  }

  create(data: CreateAttachmentData): Promise<AttachmentEntity> {
    return this.changeUsage(async () => {
      const created = await this.model.create({
        ...this.scope(),
        ticket_id: data.ticketId ? new Types.ObjectId(data.ticketId) : null,
        message_id: data.messageId ? new Types.ObjectId(data.messageId) : null,
        original_name: data.originalName,
        stored_name: data.storedName,
        mime_type: data.mimeType,
        size_bytes: data.sizeBytes,
        storage_driver: data.storageDriver,
        storage_path: data.storagePath,
        sha256: data.sha256,
        uploaded_by_type: data.uploadedByType,
        uploaded_by_id: new Types.ObjectId(data.uploadedById),
        is_scanned: data.isScanned ?? false,
        deleted_at: null,
      });
      return toEntity(created.toObject<AttachmentLean>());
    }, data);
  }

  async findById(id: string): Promise<AttachmentEntity | null> {
    if (!Types.ObjectId.isValid(id)) {
      return null;
    }
    const doc = await this.model
      .findOne({ ...this.scope(), _id: new Types.ObjectId(id), deleted_at: null })
      .lean<AttachmentLean>()
      .exec();
    return doc ? toEntity(doc) : null;
  }

  async findByIds(ids: string[]): Promise<AttachmentEntity[]> {
    const validIds = ids
      .filter((id) => Types.ObjectId.isValid(id))
      .map((id) => new Types.ObjectId(id));
    if (validIds.length === 0) {
      return [];
    }
    const docs = await this.model
      .find({ ...this.scope(), _id: trusted({ $in: validIds }), deleted_at: null })
      .lean<AttachmentLean[]>()
      .exec();
    return docs.map(toEntity);
  }

  async existsByStoragePath(storagePath: string): Promise<boolean> {
    const doc = await this.model
      .findOne({ ...this.scope(), storage_path: storagePath, deleted_at: null })
      .select({ _id: 1 })
      .lean<{ _id: Types.ObjectId }>()
      .exec();
    return doc !== null;
  }

  async sumUploadedBytesSince(
    uploaderType: AttachmentUploaderType,
    uploaderId: string,
    since: Date,
  ): Promise<number> {
    if (!Types.ObjectId.isValid(uploaderId)) {
      return 0;
    }
    const rows = await this.model
      .aggregate<{ total: number }>([
        {
          $match: {
            ...this.scope(),
            uploaded_by_type: uploaderType,
            uploaded_by_id: new Types.ObjectId(uploaderId),
            deleted_at: null,
            created_at: { $gte: since },
          },
        },
        { $group: { _id: null, total: { $sum: '$size_bytes' } } },
      ])
      .exec();
    return rows[0]?.total ?? 0;
  }

  async attachToMessage(
    attachmentIds: string[],
    ticketId: string,
    messageId: string,
  ): Promise<number> {
    const validIds = attachmentIds
      .filter((id) => Types.ObjectId.isValid(id))
      .map((id) => new Types.ObjectId(id));
    if (validIds.length === 0) {
      return 0;
    }
    const res = await this.model
      .updateMany(
        { ...this.scope(), _id: trusted({ $in: validIds }), deleted_at: null },
        {
          $set: {
            ticket_id: new Types.ObjectId(ticketId),
            message_id: new Types.ObjectId(messageId),
          },
        },
      )
      .exec();
    return res.modifiedCount;
  }

  async findUnattachedOlderThan(cutoff: Date, limit: number): Promise<AttachmentEntity[]> {
    const docs = await this.model
      .find({
        ...this.scope(),
        deleted_at: null,
        message_id: null,
        created_at: trusted({ $lt: cutoff }),
      })
      .sort({ created_at: 1 })
      .limit(limit)
      .lean<AttachmentLean[]>()
      .exec();
    return docs.map(toEntity);
  }

  async softDelete(id: string, now: Date): Promise<boolean> {
    if (!Types.ObjectId.isValid(id)) {
      return false;
    }
    return this.changeUsage(async () => {
      const res = await this.model
        .updateOne(
          { ...this.scope(), _id: new Types.ObjectId(id), deleted_at: null },
          { $set: { deleted_at: now } },
        )
        .exec();
      return res.modifiedCount > 0;
    });
  }
}
