import type { Db } from 'mongodb';

const indexName = 'idx_ws_tickets_inbox_last_message';

export async function up(db: Db): Promise<void> {
  await db
    .collection('tickets')
    .createIndex(
      { workspace_id: 1, deleted_at: 1, last_message_at: -1, _id: -1 },
      { name: indexName },
    );
}

export async function down(db: Db): Promise<void> {
  const tickets = db.collection('tickets');
  if (await tickets.indexExists(indexName)) await tickets.dropIndex(indexName);
}
