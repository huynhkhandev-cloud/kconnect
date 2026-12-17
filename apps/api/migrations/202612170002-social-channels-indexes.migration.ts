import type { Db } from 'mongodb';

export async function up(db: Db): Promise<void> {
  await db
    .collection('channel_accounts')
    .createIndex({ workspace_id: 1, kind: 1, external_id: 1 }, { unique: true });
  await db.collection('channel_accounts').createIndex({ workspace_id: 1, status: 1 });
  await db.collection('channel_accounts').createIndex({ token_expires_at: 1 });

  await db
    .collection('channel_identities')
    .createIndex({ workspace_id: 1, channel_account_id: 1, external_user_id: 1 }, { unique: true });
  await db
    .collection('channel_identities')
    .createIndex({ workspace_id: 1, kind: 1, external_user_id: 1 });

  await db
    .collection('outbound_deliveries')
    .createIndex({ workspace_id: 1, status: 1, created_at: -1 });
  await db
    .collection('outbound_deliveries')
    .createIndex({ workspace_id: 1, channel_account_id: 1, created_at: -1 });
}

export async function down(db: Db): Promise<void> {
  await db
    .collection('channel_accounts')
    .dropIndexes()
    .catch(() => undefined);
  await db
    .collection('channel_identities')
    .dropIndexes()
    .catch(() => undefined);
  await db
    .collection('outbound_deliveries')
    .dropIndexes()
    .catch(() => undefined);
}
