import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types, trusted } from 'mongoose';
import { DEFAULT_AI_GUARDRAILS, type AiSettingsEntity } from '../../domain/ai-knowledge.entity';
import type {
  AiSettingsRepository,
  UpsertAiSettingsPatch,
} from '../../domain/ai-knowledge.repository';
import { AiSettingsSchemaModel, type AiSettingsDocument } from '../schemas/ai-settings.schema';

function toEntity(doc: AiSettingsDocument): AiSettingsEntity {
  return {
    id: doc._id.toString(),
    workspaceId: doc.workspace_id.toString(),
    mode: doc.mode,
    channels: (doc.channels ?? []).map((id) => id.toString()),
    provider: doc.provider,
    hub: {
      baseUrl: doc.hub?.base_url ?? null,
      orgId: doc.hub?.org_id ?? null,
      keyCiphertext: doc.hub?.key_ciphertext ?? null,
      keyLast4: doc.hub?.key_last4 ?? null,
      status: doc.hub?.status ?? 'unverified',
      lastCheckedAt: doc.hub?.last_checked_at ?? null,
      lastError: doc.hub?.last_error ?? null,
      warnings: doc.hub?.warnings ?? [],
    },
    guardrails: {
      ...DEFAULT_AI_GUARDRAILS,
      ...(doc.guardrails ?? {}),
    },
    updatedBy: doc.updated_by ? doc.updated_by.toString() : null,
    createdAt: doc.created_at,
    updatedAt: doc.updated_at,
    version: doc.version,
  };
}

@Injectable()
export class AiSettingsMongoRepository implements AiSettingsRepository {
  constructor(
    @InjectModel(AiSettingsSchemaModel.name)
    private readonly model: Model<AiSettingsDocument>,
  ) {}

  async findByWorkspaceId(workspaceId: string): Promise<AiSettingsEntity | null> {
    if (!Types.ObjectId.isValid(workspaceId)) return null;
    const doc = await this.model.findOne({ workspace_id: new Types.ObjectId(workspaceId) }).exec();
    return doc ? toEntity(doc) : null;
  }

  async upsert(workspaceId: string, patch: UpsertAiSettingsPatch): Promise<AiSettingsEntity> {
    const wsOid = new Types.ObjectId(workspaceId);
    const set: Record<string, unknown> = {};
    if (patch.mode !== undefined) set.mode = patch.mode;
    if (patch.channels !== undefined) {
      set.channels = patch.channels
        .filter((id) => Types.ObjectId.isValid(id))
        .map((id) => new Types.ObjectId(id));
    }
    if (patch.provider !== undefined) set.provider = patch.provider;
    if (patch.guardrails !== undefined) set.guardrails = patch.guardrails;
    if (patch.updatedBy !== undefined) {
      set.updated_by =
        patch.updatedBy && Types.ObjectId.isValid(patch.updatedBy)
          ? new Types.ObjectId(patch.updatedBy)
          : null;
    }
    if (patch.hub !== undefined) {
      set.hub = {
        base_url: patch.hub.baseUrl,
        org_id: patch.hub.orgId,
        key_ciphertext: patch.hub.keyCiphertext,
        key_last4: patch.hub.keyLast4,
        status: patch.hub.status,
        last_checked_at: patch.hub.lastCheckedAt,
        last_error: patch.hub.lastError,
        warnings: patch.hub.warnings,
      };
    }

    const doc = await this.model
      .findOneAndUpdate(
        { workspace_id: wsOid },
        trusted({
          $set: set,
          $setOnInsert: { workspace_id: wsOid },
        }),
        { upsert: true, returnDocument: 'after' },
      )
      .exec();
    return toEntity(doc);
  }

  async listConnectedWorkspaces(): Promise<AiSettingsEntity[]> {
    const docs = await this.model
      .find({ 'hub.status': 'ok', 'hub.key_ciphertext': trusted({ $ne: null }) })
      .exec();
    return docs.map(toEntity);
  }
}
