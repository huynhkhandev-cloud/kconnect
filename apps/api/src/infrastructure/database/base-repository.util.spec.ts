import { randomBytes } from 'node:crypto';
import { Test } from '@nestjs/testing';
import { Schema, type Connection } from 'mongoose';
import { AppConfigModule } from '../../common/config/app-config.module';
import { AppError } from '../../common/errors/app-error.util';
import {
  clearAllCollections,
  startTestMongoReplSet,
  type TestMongoContext,
} from '../../../test/helpers/mongo-replset.util';
import {
  applySoftDeleteFilter,
  assertOptimisticUpdate,
  SCHEMA_TIMESTAMPS_OPTION,
  SCHEMA_VERSION_KEY,
} from './base-repository.util';
import {
  buildCursorFilter,
  decodeCursor,
  encodeCursor,
  sliceCursorPage,
} from './cursor-pagination.util';
import { DatabaseReadinessService } from './database-readiness.service';
import { DatabaseModule } from './database.module';
import { isValidObjectId, toHexId, toObjectId } from './object-id.util';

interface SampleItemDoc {
  title: string;
  deleted_at: Date | null;
  created_at: Date;
  updated_at: Date;
  version: number;
}

const sampleItemSchema = new Schema<SampleItemDoc>(
  {
    title: { type: String, required: true },
    deleted_at: { type: Date, default: null },
  },
  {
    collection: 'sample_items',
    timestamps: SCHEMA_TIMESTAMPS_OPTION,
    versionKey: SCHEMA_VERSION_KEY,
  },
);

describe('NFR-MNT-004 / T0.5.1, T0.5.3, T0.5.4 Database module, repository helpers, and replica-set harness', () => {
  let mongoCtx: TestMongoContext;

  beforeAll(async () => {
    mongoCtx = await startTestMongoReplSet();
  }, 60_000);

  afterEach(async () => {
    await clearAllCollections(mongoCtx.connection);
  });

  afterAll(async () => {
    if (mongoCtx) {
      await mongoCtx.cleanup();
    }
  });

  it('validates and casts ObjectIds safely', () => {
    const hex = '6571a1f2c3d4e5f607182930';
    expect(isValidObjectId(hex)).toBe(true);
    expect(isValidObjectId('not-valid')).toBe(false);

    const oid = toObjectId(hex);
    expect(toHexId(oid)).toBe(hex);
    expect(toHexId(hex)).toBe(hex);

    expect(() => toObjectId('bad-id', 'ticket_id')).toThrow(AppError);
  });

  it('supports soft-delete filtering, snake_case timestamps, and optimistic version checks', async () => {
    const SampleModel = mongoCtx.connection.model<SampleItemDoc>('SampleItem', sampleItemSchema);
    const active = await SampleModel.create({ title: 'First item' });
    await SampleModel.create({ title: 'Deleted item', deleted_at: new Date() });

    expect(active.created_at).toBeInstanceOf(Date);
    expect(active.updated_at).toBeInstanceOf(Date);
    expect(active.version).toBe(0);

    const activeDocs = await SampleModel.find(applySoftDeleteFilter({})).lean();
    expect(activeDocs).toHaveLength(1);
    expect(activeDocs[0]?.title).toBe('First item');

    // Optimistic update succeeds on matching version
    const okUpdate = await SampleModel.updateOne(
      applySoftDeleteFilter({ _id: active._id, version: 0 }),
      { $set: { title: 'Updated item' }, $inc: { version: 1 } },
    );
    await expect(
      assertOptimisticUpdate({
        matchedCount: okUpdate.matchedCount,
        expectedVersion: 0,
        existsCheck: async () =>
          Boolean(await SampleModel.exists(applySoftDeleteFilter({ _id: active._id }))),
      }),
    ).resolves.toBeUndefined();

    // Stale version fails with 409 version_conflict
    const staleUpdate = await SampleModel.updateOne(
      applySoftDeleteFilter({ _id: active._id, version: 0 }),
      { $set: { title: 'Stale write' }, $inc: { version: 1 } },
    );
    await expect(
      assertOptimisticUpdate({
        matchedCount: staleUpdate.matchedCount,
        expectedVersion: 0,
        existsCheck: async () =>
          Boolean(await SampleModel.exists(applySoftDeleteFilter({ _id: active._id }))),
      }),
    ).rejects.toMatchObject({ code: 'version_conflict', statusCode: 409 });

    // Missing document fails with 404
    const missingId = toObjectId('6571a1f2c3d4e5f607182931');
    await expect(
      assertOptimisticUpdate({
        matchedCount: 0,
        expectedVersion: 0,
        existsCheck: async () =>
          Boolean(await SampleModel.exists(applySoftDeleteFilter({ _id: missingId }))),
        notFoundCode: 'ticket_not_found',
      }),
    ).rejects.toMatchObject({ code: 'ticket_not_found', statusCode: 404 });
  });

  it('paginates deterministically with opaque cursors and rejects malformed cursors', async () => {
    const SampleModel = mongoCtx.connection.model<SampleItemDoc>('SampleItem', sampleItemSchema);
    const t1 = new Date('2026-12-14T10:00:00.000Z');
    const t2 = new Date('2026-12-14T10:01:00.000Z');
    const t3 = new Date('2026-12-14T10:02:00.000Z');

    await SampleModel.create([
      { title: 'Item 1', created_at: t1, updated_at: t1 },
      { title: 'Item 2', created_at: t2, updated_at: t2 },
      { title: 'Item 3', created_at: t3, updated_at: t3 },
    ]);

    const limit = 2;
    const rawPage1 = await SampleModel.find(applySoftDeleteFilter({}))
      .sort({ created_at: -1, _id: -1 })
      .limit(limit + 1)
      .lean();

    const page1 = sliceCursorPage(rawPage1, limit, (doc) => ({
      v: doc.created_at.toISOString(),
      id: toHexId(doc._id),
    }));
    expect(page1.items.map((d) => d.title)).toEqual(['Item 3', 'Item 2']);
    expect(page1.has_more).toBe(true);
    expect(page1.next_cursor).toBeTruthy();

    const cursorFilter = buildCursorFilter({
      cursor: page1.next_cursor ?? undefined,
      sortField: 'created_at',
      sortDirection: -1,
      isDateField: true,
    });
    const rawPage2 = await SampleModel.find(applySoftDeleteFilter(cursorFilter))
      .sort({ created_at: -1, _id: -1 })
      .limit(limit + 1)
      .lean();

    const page2 = sliceCursorPage(rawPage2, limit, (doc) => ({
      v: doc.created_at.toISOString(),
      id: toHexId(doc._id),
    }));
    expect(page2.items.map((d) => d.title)).toEqual(['Item 1']);
    expect(page2.has_more).toBe(false);
    expect(page2.next_cursor).toBeNull();

    const encoded = encodeCursor({ v: 42, id: '6571a1f2c3d4e5f607182930' });
    expect(decodeCursor(encoded)).toEqual({ v: 42, id: '6571a1f2c3d4e5f607182930' });
    expect(() => decodeCursor('not-valid-base64-json')).toThrow(AppError);
  });

  it('executes real MongoDB multi-document transactions on MongoMemoryReplSet (commit and abort)', async () => {
    const SampleModel = mongoCtx.connection.model<SampleItemDoc>('SampleItem', sampleItemSchema);
    await SampleModel.createCollection();

    const commitSession = await mongoCtx.connection.startSession();
    try {
      await commitSession.withTransaction(async () => {
        await SampleModel.create([{ title: 'Tx A' }, { title: 'Tx B' }], {
          session: commitSession,
          ordered: true,
        });
      });
    } finally {
      await commitSession.endSession();
    }

    expect(await SampleModel.countDocuments()).toBe(2);

    const abortSession = await mongoCtx.connection.startSession();
    try {
      await expect(
        abortSession.withTransaction(async () => {
          await SampleModel.create([{ title: 'Should Rollback' }], { session: abortSession });
          throw new Error('simulated failure');
        }),
      ).rejects.toThrow('simulated failure');
    } finally {
      await abortSession.endSession();
    }

    expect(await SampleModel.countDocuments()).toBe(2);
  });

  it('connects DatabaseModule to MongoDB and reports live status through DatabaseReadinessService', async () => {
    const prevUri = process.env.MONGODB_URI;
    const prevDb = process.env.MONGODB_DB_NAME;
    const prevJwt = process.env.JWT_ACCESS_SECRET;
    const prevKey = process.env.APP_ENCRYPTION_KEY;
    const prevRedis = process.env.REDIS_URL;

    process.env.NODE_ENV = 'test';
    process.env.MONGODB_URI = mongoCtx.uri;
    process.env.MONGODB_DB_NAME = mongoCtx.dbName;
    process.env.JWT_ACCESS_SECRET = randomBytes(32).toString('hex');
    process.env.APP_ENCRYPTION_KEY = randomBytes(32).toString('base64');
    process.env.REDIS_URL = '';

    const moduleRef = await Test.createTestingModule({
      imports: [AppConfigModule, DatabaseModule],
    }).compile();

    try {
      const readiness = moduleRef.get(DatabaseReadinessService);
      const conn = moduleRef.get<Connection>('DatabaseConnection');
      await conn.asPromise();

      expect(await readiness.check()).toEqual({ mongodb: 'up', redis: 'disabled' });
    } finally {
      await moduleRef.close();
      process.env.MONGODB_URI = prevUri;
      process.env.MONGODB_DB_NAME = prevDb;
      process.env.JWT_ACCESS_SECRET = prevJwt;
      process.env.APP_ENCRYPTION_KEY = prevKey;
      if (prevRedis === undefined) delete process.env.REDIS_URL;
      else process.env.REDIS_URL = prevRedis;
    }
  });
});
