import type { Db } from 'mongodb';

// Build all replacements before releasing any of the legacy constraints.
// Documents with a missing workspace_id continue to share a single legacy key.
export async function up(db: Db): Promise<void> {
  await db
    .collection('tickets')
    .createIndex({ workspace_id: 1, code: 1 }, { unique: true, name: 'uq_ws_tickets_code' });
  await db.collection('contacts').createIndex(
    { workspace_id: 1, external_id: 1 },
    {
      unique: true,
      name: 'uq_ws_contacts_external_id',
      partialFilterExpression: { external_id: { $type: 'string' }, deleted_at: null },
    },
  );
  await db.collection('teams').createIndex(
    { workspace_id: 1, name: 1 },
    {
      unique: true,
      name: 'uq_ws_teams_name',
      collation: { locale: 'en', strength: 2 },
      partialFilterExpression: { deleted_at: null },
    },
  );
  for (const [name, index] of [
    ['tickets', 'uq_tickets_code'],
    ['contacts', 'uq_contacts_external_id'],
    ['teams', 'uq_teams_name'],
  ] as const) {
    const collection = db.collection(name);
    if (await collection.indexExists(index)) await collection.dropIndex(index);
  }
}

export async function down(_db: Db): Promise<void> {
  // Different workspaces may already share codes, external ids and team names.
  // Retain compound uniqueness during rollback to preserve those records.
}
