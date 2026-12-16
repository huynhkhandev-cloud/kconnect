import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, trusted, Types } from 'mongoose';
import { TenantContext } from '../../../common/tenancy/tenant-context.util';
import type { InboundEmailQueue, ParkedEmail } from '../domain/inbound-email-queue.repository';
import { InboundEmail } from './inbound-email-queue.schema';

const RETENTION_MS = 7 * 24 * 60 * 60 * 1000;

@Injectable()
export class InboundEmailQueueMongoRepository implements InboundEmailQueue {
  constructor(@InjectModel(InboundEmail.name) private readonly model: Model<InboundEmail>) {}

  private workspace() {
    return new Types.ObjectId(TenantContext.requireWorkspaceId());
  }

  async park(item: ParkedEmail, now: Date) {
    // A webhook redelivery must not restart the seven-day clock.
    await this.model
      .updateOne(
        { workspace_id: this.workspace(), message_key: item.key },
        {
          $setOnInsert: {
            channel_id: new Types.ObjectId(item.channelId),
            ciphertext: item.ciphertext,
            expires_at: new Date(now.getTime() + RETENTION_MS),
          },
        },
        { upsert: true },
      )
      .exec();
  }

  async pending(now: Date) {
    const workspace_id = this.workspace();
    await this.model.deleteMany({ workspace_id, expires_at: trusted({ $lte: now }) }).exec();
    const rows = await this.model
      .find({ workspace_id, expires_at: trusted({ $gt: now }) })
      .sort({ expires_at: 1 })
      .limit(50)
      .lean()
      .exec();
    return rows.map((row) => ({
      channelId: row.channel_id.toHexString(),
      key: row.message_key,
      ciphertext: row.ciphertext,
    }));
  }

  async remove(key: string) {
    await this.model.deleteOne({ workspace_id: this.workspace(), message_key: key }).exec();
  }
}
