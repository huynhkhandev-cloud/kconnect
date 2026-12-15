import type { Db } from 'mongodb';

const THIRTY_DAYS_SECONDS = 30 * 24 * 60 * 60;

export async function up(db: Db): Promise<void> {
  await db.collection('automation_rules').createIndex(
    { trigger: 1, is_active: 1, position: 1 },
    {
      name: 'idx_automation_rules_trigger_is_active_position',
      partialFilterExpression: { deleted_at: null },
    },
  );

  await db
    .collection('automation_runs')
    .createIndex(
      { ticket_id: 1, created_at: -1 },
      { name: 'idx_automation_runs_ticket_id_created_at' },
    );

  await db
    .collection('automation_runs')
    .createIndex(
      { rule_id: 1, created_at: -1 },
      { name: 'idx_automation_runs_rule_id_created_at' },
    );

  await db.collection('automation_runs').createIndex(
    { rule_id: 1, ticket_id: 1, event_id: 1 },
    {
      name: 'uq_automation_runs_rule_ticket_event',
      unique: true,
      partialFilterExpression: { event_id: { $type: 'string' } },
    },
  );

  await db.collection('automation_runs').createIndex(
    { created_at: 1 },
    {
      name: 'idx_automation_runs_created_at_ttl',
      expireAfterSeconds: THIRTY_DAYS_SECONDS,
    },
  );
}

export async function down(db: Db): Promise<void> {
  const dropSafe = async (collection: string, name: string) => {
    try {
      await db.collection(collection).dropIndex(name);
    } catch {
      // Index may not exist
    }
  };
  await dropSafe('automation_rules', 'idx_automation_rules_trigger_is_active_position');
  await dropSafe('automation_runs', 'idx_automation_runs_ticket_id_created_at');
  await dropSafe('automation_runs', 'idx_automation_runs_rule_id_created_at');
  await dropSafe('automation_runs', 'uq_automation_runs_rule_ticket_event');
  await dropSafe('automation_runs', 'idx_automation_runs_created_at_ttl');
}
