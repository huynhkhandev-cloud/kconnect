import type { Db } from 'mongodb';

const indexes: Array<{ collection: string; fields: Record<string, 1 | -1>; ttl?: number }> = [
  { collection: 'attachments', fields: { workspace_id: 1, deleted_at: 1, size_bytes: 1 } },
  { collection: 'platform_audit_logs', fields: { actor_user_id: 1, created_at: -1 } },
  { collection: 'platform_audit_logs', fields: { created_at: -1, _id: -1 } },
  { collection: 'platform_announcements', fields: { ends_at: 1, starts_at: 1 } },
  { collection: 'platform_step_ups', fields: { expires_at: 1 }, ttl: 0 },
  { collection: 'payment_transactions', fields: { transfer_type: 1, transaction_date: 1 } },
  { collection: 'payment_transactions', fields: { reference_code: 1 } },
  { collection: 'payment_transactions', fields: { code: 1 } },
  { collection: 'invoices', fields: { status: 1, due_at: 1 } },
  { collection: 'subscription_events', fields: { type: 1, created_at: 1 } },
  { collection: 'payments', fields: { transaction_id: 1 } },
];

export async function up(db: Db): Promise<void> {
  for (const { collection, fields, ttl } of indexes) {
    await db
      .collection(collection)
      .createIndex(fields, ttl === undefined ? {} : { expireAfterSeconds: ttl });
  }
}

export async function down(db: Db): Promise<void> {
  for (const { collection, fields } of indexes) {
    const name = Object.entries(fields)
      .map(([field, direction]) => field + '_' + direction)
      .join('_');
    await db
      .collection(collection)
      .dropIndex(name)
      .catch((error: unknown) => {
        if (error instanceof Error && 'code' in error && (error.code === 26 || error.code === 27))
          return;
        throw error;
      });
  }
}
