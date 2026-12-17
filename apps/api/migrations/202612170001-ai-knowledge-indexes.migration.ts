import type { Db, IndexDescription } from 'mongodb';

const AI_ANSWER_TTL_SECONDS = 180 * 24 * 60 * 60;

async function ensureIndexesSafe(db: Db, name: string, specs: IndexDescription[]): Promise<void> {
  const col = db.collection(name);
  for (const spec of specs) {
    try {
      await col.createIndex(spec.key, {
        ...(spec.name ? { name: spec.name } : {}),
        ...(spec.unique !== undefined ? { unique: spec.unique } : {}),
        ...(spec.expireAfterSeconds !== undefined
          ? { expireAfterSeconds: spec.expireAfterSeconds }
          : {}),
      });
    } catch (err) {
      if ((err as { code?: number }).code !== 85) {
        throw err;
      }
    }
  }
}

/**
 * EPIC-7 (M6) Migration: tenant-scoped indexes (`workspace_id` first) for
 * `ai_settings`, `knowledge_documents`, and `ai_answers` (docs/21 §5).
 */
export async function up(db: Db): Promise<void> {
  await ensureIndexesSafe(db, 'ai_settings', [
    { key: { workspace_id: 1 }, name: 'ai_settings_ws_uq', unique: true },
    { key: { workspace_id: 1, 'hub.status': 1 }, name: 'ai_settings_ws_hub_status_idx' },
  ]);

  await ensureIndexesSafe(db, 'knowledge_documents', [
    { key: { workspace_id: 1, external_id: 1 }, name: 'knowledge_docs_ws_ext_uq', unique: true },
    {
      key: { workspace_id: 1, status: 1, updated_at: -1 },
      name: 'knowledge_docs_ws_status_updated_idx',
    },
  ]);

  await ensureIndexesSafe(db, 'ai_answers', [
    { key: { workspace_id: 1, message_id: 1 }, name: 'ai_answers_ws_msg_uq', unique: true },
    { key: { workspace_id: 1, created_at: -1 }, name: 'ai_answers_ws_created_idx' },
    {
      key: { workspace_id: 1, ticket_id: 1, outcome: 1 },
      name: 'ai_answers_ws_ticket_outcome_idx',
    },
    {
      key: { created_at: 1 },
      name: 'ai_answers_ttl_180d_idx',
      expireAfterSeconds: AI_ANSWER_TTL_SECONDS,
    },
  ]);
}

export async function down(db: Db): Promise<void> {
  await db
    .collection('ai_answers')
    .dropIndex('ai_answers_ttl_180d_idx')
    .catch(() => undefined);
}
