import type { Db } from 'mongodb';

export async function up(db: Db): Promise<void> {
  await db.collection('message_templates').createIndex({ workspace_id: 1, created_at: -1 });
  await db
    .collection('sending_domains')
    .createIndex({ workspace_id: 1, domain: 1 }, { unique: true });
  await db
    .collection('suppression_entries')
    .createIndex({ workspace_id: 1, channel: 1, address: 1 }, { unique: true });
  await db.collection('campaigns').createIndex({ workspace_id: 1, created_at: -1 });
  await db
    .collection('campaign_recipients')
    .createIndex(
      { workspace_id: 1, campaign_id: 1, customer_id: 1, step_index: 1 },
      { unique: true },
    );
  await db.collection('campaign_recipients').createIndex({ provider_message_id: 1 });
}

export async function down(db: Db): Promise<void> {
  for (const col of [
    'message_templates',
    'sending_domains',
    'suppression_entries',
    'campaigns',
    'campaign_recipients',
  ]) {
    await db
      .collection(col)
      .dropIndexes()
      .catch(() => undefined);
  }
}
