import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import type { WebhookEventType } from '@kconnect/shared';
import { Model, trusted, Types } from 'mongoose';
import type {
  ApiTokenEntity,
  WebhookDeliveryEntity,
  WebhookEndpointEntity,
} from '../domain/integrations.entity';
import type {
  CreateApiTokenRecord,
  CreateWebhookDeliveryRecord,
  CreateWebhookEndpointRecord,
  IntegrationsRepository,
  UpdateWebhookDeliveryRecord,
  UpdateWebhookEndpointRecord,
} from '../domain/integrations.repository';
import { ApiTokenDocument, type HydratedApiTokenDocument } from './schemas/api-token.schema';
import {
  WebhookDeliveryDocument,
  type HydratedWebhookDeliveryDocument,
} from './schemas/webhook-delivery.schema';
import {
  WebhookEndpointDocument,
  type HydratedWebhookEndpointDocument,
} from './schemas/webhook-endpoint.schema';

function toTokenEntity(doc: ApiTokenDocument): ApiTokenEntity {
  return {
    id: doc._id.toHexString(),
    workspaceId: doc.workspace_id?.toHexString(),
    name: doc.name,
    tokenPrefix: doc.token_prefix,
    tokenHash: doc.token_hash,
    scopes: doc.scopes,
    createdByUserId: doc.created_by_user_id.toHexString(),
    expiresAt: doc.expires_at ?? null,
    revokedAt: doc.revoked_at ?? null,
    lastUsedAt: doc.last_used_at ?? null,
    createdAt: doc.created_at,
    updatedAt: doc.updated_at,
  };
}

function toEndpointEntity(doc: WebhookEndpointDocument): WebhookEndpointEntity {
  return {
    id: doc._id.toHexString(),
    name: doc.name,
    url: doc.url,
    events: doc.events,
    secretEncrypted: doc.secret_encrypted,
    isActive: doc.is_active,
    createdByUserId: doc.created_by_user_id.toHexString(),
    createdAt: doc.created_at,
    updatedAt: doc.updated_at,
  };
}

function toDeliveryEntity(doc: WebhookDeliveryDocument): WebhookDeliveryEntity {
  return {
    id: doc._id.toHexString(),
    endpointId: doc.endpoint_id.toHexString(),
    deliveryId: doc.delivery_id,
    eventType: doc.event_type,
    payload: doc.payload ?? {},
    status: doc.status,
    attemptCount: doc.attempt_count ?? 0,
    maxAttempts: doc.max_attempts ?? 5,
    responseStatus: doc.response_status ?? null,
    errorMessage: doc.error_message ?? null,
    nextRetryAt: doc.next_retry_at ?? null,
    deliveredAt: doc.delivered_at ?? null,
    createdAt: doc.created_at,
    updatedAt: doc.updated_at,
  };
}

@Injectable()
export class IntegrationsMongoRepository implements IntegrationsRepository {
  constructor(
    @InjectModel(ApiTokenDocument.name)
    private readonly tokenModel: Model<HydratedApiTokenDocument>,
    @InjectModel(WebhookEndpointDocument.name)
    private readonly endpointModel: Model<HydratedWebhookEndpointDocument>,
    @InjectModel(WebhookDeliveryDocument.name)
    private readonly deliveryModel: Model<HydratedWebhookDeliveryDocument>,
  ) {}

  async listApiTokens(): Promise<ApiTokenEntity[]> {
    const docs = await this.tokenModel.find().sort({ created_at: -1 }).lean().exec();
    return docs.map((doc) => toTokenEntity(doc));
  }

  async findApiTokenByHash(tokenHash: string): Promise<ApiTokenEntity | null> {
    const doc = await this.tokenModel.findOne({ token_hash: tokenHash }).lean().exec();
    return doc ? toTokenEntity(doc) : null;
  }

  async createApiToken(input: CreateApiTokenRecord): Promise<ApiTokenEntity> {
    const created = await this.tokenModel.create({
      name: input.name,
      token_prefix: input.tokenPrefix,
      token_hash: input.tokenHash,
      scopes: input.scopes,
      created_by_user_id: new Types.ObjectId(input.createdByUserId),
      expires_at: input.expiresAt,
    });
    return toTokenEntity(created.toObject());
  }

  async revokeApiToken(id: string, revokedAt: Date): Promise<ApiTokenEntity | null> {
    if (!Types.ObjectId.isValid(id)) return null;
    const updated = await this.tokenModel
      .findByIdAndUpdate(id, { $set: { revoked_at: revokedAt } }, { returnDocument: 'after' })
      .lean()
      .exec();
    return updated ? toTokenEntity(updated) : null;
  }

  async touchApiTokenLastUsed(id: string, now: Date): Promise<void> {
    if (!Types.ObjectId.isValid(id)) return;
    await this.tokenModel
      .updateOne({ _id: new Types.ObjectId(id) }, { $max: { last_used_at: now } })
      .exec();
  }

  async listWebhookEndpoints(): Promise<WebhookEndpointEntity[]> {
    const docs = await this.endpointModel.find().sort({ created_at: -1 }).lean().exec();
    return docs.map((doc) => toEndpointEntity(doc));
  }

  async findActiveEndpointsForEvent(eventType: WebhookEventType): Promise<WebhookEndpointEntity[]> {
    const docs = await this.endpointModel
      .find({ is_active: true, events: eventType })
      .lean()
      .exec();
    return docs.map((doc) => toEndpointEntity(doc));
  }

  async findWebhookEndpointById(id: string): Promise<WebhookEndpointEntity | null> {
    if (!Types.ObjectId.isValid(id)) return null;
    const doc = await this.endpointModel.findById(id).lean().exec();
    return doc ? toEndpointEntity(doc) : null;
  }

  async createWebhookEndpoint(input: CreateWebhookEndpointRecord): Promise<WebhookEndpointEntity> {
    const created = await this.endpointModel.create({
      name: input.name,
      url: input.url,
      events: input.events,
      secret_encrypted: input.secretEncrypted,
      is_active: input.isActive,
      created_by_user_id: new Types.ObjectId(input.createdByUserId),
    });
    return toEndpointEntity(created.toObject());
  }

  async updateWebhookEndpoint(
    id: string,
    patch: UpdateWebhookEndpointRecord,
  ): Promise<WebhookEndpointEntity | null> {
    if (!Types.ObjectId.isValid(id)) return null;
    const update: Record<string, unknown> = {};
    if (patch.name !== undefined) update.name = patch.name;
    if (patch.url !== undefined) update.url = patch.url;
    if (patch.events !== undefined) update.events = patch.events;
    if (patch.isActive !== undefined) update.is_active = patch.isActive;
    const updated = await this.endpointModel
      .findByIdAndUpdate(id, { $set: update }, { returnDocument: 'after' })
      .lean()
      .exec();
    return updated ? toEndpointEntity(updated) : null;
  }

  async deleteWebhookEndpoint(id: string): Promise<boolean> {
    if (!Types.ObjectId.isValid(id)) return false;
    const res = await this.endpointModel.deleteOne({ _id: new Types.ObjectId(id) }).exec();
    return res.deletedCount > 0;
  }

  async createWebhookDelivery(input: CreateWebhookDeliveryRecord): Promise<WebhookDeliveryEntity> {
    const created = await this.deliveryModel.create({
      endpoint_id: new Types.ObjectId(input.endpointId),
      delivery_id: input.deliveryId,
      event_type: input.eventType,
      payload: input.payload,
      status: 'pending',
      attempt_count: 0,
      next_retry_at: new Date(Date.now() + 30_000),
      max_attempts: input.maxAttempts,
    });
    return toDeliveryEntity(created.toObject());
  }

  async updateWebhookDelivery(
    id: string,
    patch: UpdateWebhookDeliveryRecord,
  ): Promise<WebhookDeliveryEntity | null> {
    if (!Types.ObjectId.isValid(id)) return null;
    const updated = await this.deliveryModel
      .findByIdAndUpdate(
        id,
        {
          $set: {
            status: patch.status,
            attempt_count: patch.attemptCount,
            response_status: patch.responseStatus,
            error_message: patch.errorMessage,
            next_retry_at: patch.nextRetryAt,
            delivered_at: patch.deliveredAt,
          },
        },
        { returnDocument: 'after' },
      )
      .lean()
      .exec();
    return updated ? toDeliveryEntity(updated) : null;
  }

  async listDeliveriesForEndpoint(
    endpointId: string,
    limit: number,
  ): Promise<WebhookDeliveryEntity[]> {
    if (!Types.ObjectId.isValid(endpointId)) return [];
    const docs = await this.deliveryModel
      .find({ endpoint_id: new Types.ObjectId(endpointId) })
      .sort({ created_at: -1 })
      .limit(limit)
      .lean()
      .exec();
    return docs.map((doc) => toDeliveryEntity(doc));
  }

  async claimDueDelivery(now: Date, leaseUntil: Date): Promise<WebhookDeliveryEntity | null> {
    const claimed = await this.deliveryModel
      .findOneAndUpdate(
        {
          status: 'pending',
          next_retry_at: trusted({ $ne: null, $lte: now }),
        },
        { $set: { next_retry_at: leaseUntil } },
        { sort: { next_retry_at: 1 }, returnDocument: 'after' },
      )
      .lean()
      .exec();
    return claimed ? toDeliveryEntity(claimed) : null;
  }
}
