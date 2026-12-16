import type { Db } from 'mongodb';

const indexes: Array<[string, Record<string, 1>]> = [
  ['workspaces', { status: 1, purge_after: 1 }],
  ['workspaces', { status: 1, last_login_at: 1, created_at: 1 }],
  ['workspace_exports', { workspace_id: 1, requested_by: 1 }],
  ['workspace_exports', { status: 1, created_at: 1 }],
  ['workspace_exports', { expires_at: 1 }],
];

export async function up(db: Db) {
  // Archive files and partial chunks must be removed by the worker before deleting job metadata.
  for (const [name, keys] of indexes) await db.collection(name).createIndex(keys);
}

export async function down(db: Db) {
  for (const [name, keys] of indexes) {
    try {
      await db.collection(name).dropIndex(
        Object.keys(keys)
          .map((field) => field + '_1')
          .join('_'),
      );
    } catch (error) {
      if (!(error instanceof Error && 'code' in error && (error.code === 26 || error.code === 27)))
        throw error;
    }
  }
}
