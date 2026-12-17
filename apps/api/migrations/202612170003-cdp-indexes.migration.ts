import type { Db } from 'mongodb';

export async function up(db: Db): Promise<void> {
  await db
    .collection('cdp_field_definitions')
    .createIndex({ workspace_id: 1, key: 1 }, { unique: true });
  await db.collection('import_batches').createIndex({ workspace_id: 1, created_at: -1 });
  await db.collection('raw_records').createIndex({ workspace_id: 1, batch_id: 1, row_no: 1 });
  await db
    .collection('clean_records')
    .createIndex({ workspace_id: 1, batch_id: 1, has_needs_review: 1 });
  await db.collection('customers').createIndex({ workspace_id: 1, status: 1, created_at: -1 });
  await db
    .collection('customer_identities')
    .createIndex({ workspace_id: 1, type: 1, value_normalized: 1 }, { unique: true });
  await db
    .collection('consents')
    .createIndex({ workspace_id: 1, customer_id: 1, channel: 1, purpose: 1 }, { unique: true });
  await db.collection('segments').createIndex({ workspace_id: 1, created_at: -1 });
}

export async function down(db: Db): Promise<void> {
  for (const col of [
    'cdp_field_definitions',
    'import_batches',
    'raw_records',
    'clean_records',
    'customers',
    'customer_identities',
    'consents',
    'segments',
  ]) {
    await db
      .collection(col)
      .dropIndexes()
      .catch(() => undefined);
  }
}
