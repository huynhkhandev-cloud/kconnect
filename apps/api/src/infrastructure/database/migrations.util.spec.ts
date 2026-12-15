import { resolve } from 'node:path';
import {
  startTestMongoReplSet,
  type TestMongoContext,
} from '../../../test/helpers/mongo-replset.util';
import { runMigrations } from './migrations.util';

describe('T0.5.2 migrate-mongo baseline migration and idempotency', () => {
  jest.setTimeout(60_000);
  let mongoCtx: TestMongoContext;

  beforeAll(async () => {
    mongoCtx = await startTestMongoReplSet();
  }, 60_000);

  afterAll(async () => {
    if (mongoCtx) {
      await mongoCtx.cleanup();
    }
  });

  it('applies baseline indexes on an empty DB and is a no-op when run twice', async () => {
    const migrationsDir = resolve(__dirname, '../../../migrations');

    const firstRun = await runMigrations({
      uri: mongoCtx.uri,
      dbName: mongoCtx.dbName,
      migrationsDir,
    });
    expect(firstRun).toContain('202612140001-baseline-indexes.migration.ts');
    expect(firstRun.length).toBeGreaterThanOrEqual(4);

    const secondRun = await runMigrations({
      uri: mongoCtx.uri,
      dbName: mongoCtx.dbName,
      migrationsDir,
    });
    expect(secondRun).toEqual([]);

    const db = mongoCtx.connection.db;
    expect(db).toBeDefined();
    if (!db) {
      return;
    }

    const userIndexes = await db.collection('users').indexes();
    expect(userIndexes.map((idx) => idx.name)).toEqual(
      expect.arrayContaining([
        'uq_users_email',
        'idx_users_role_status',
        'idx_users_availability_status',
      ]),
    );

    const refreshIndexes = await db.collection('refresh_tokens').indexes();
    expect(refreshIndexes.map((idx) => idx.name)).toEqual(
      expect.arrayContaining([
        'uq_refresh_tokens_token_hash',
        'idx_refresh_tokens_user_id',
        'idx_refresh_tokens_expires_at',
      ]),
    );

    const teamMemberIndexes = await db.collection('team_members').indexes();
    expect(teamMemberIndexes.map((idx) => idx.name)).toEqual(
      expect.arrayContaining(['uq_team_members_team_id_user_id', 'idx_team_members_user_id']),
    );

    const counterDoc = await db
      .collection<{ _id: string; seq: number }>('counters')
      .findOne({ _id: 'ticket_code' });
    expect(counterDoc?.seq).toBe(0);
  });
});
