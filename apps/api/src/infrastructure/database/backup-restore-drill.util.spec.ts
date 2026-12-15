import { randomBytes } from 'node:crypto';
import mongoose from 'mongoose';
import {
  startTestMongoReplSet,
  type TestMongoContext,
} from '../../../test/helpers/mongo-replset.util';
import {
  decryptBackupPayload,
  encryptBackupPayload,
  exportLogicalSnapshot,
  restoreLogicalSnapshotAndVerify,
  type LogicalBackupSnapshot,
} from './backup-restore-drill.util';

describe('S5.3 / T5.3.3 Encrypted MongoDB backup & scratch restore drill', () => {
  jest.setTimeout(60_000);

  let mongoCtx: TestMongoContext;

  beforeAll(async () => {
    mongoCtx = await startTestMongoReplSet();
  });

  afterAll(async () => {
    if (mongoCtx) await mongoCtx.cleanup();
  });

  it('encrypts a logical snapshot with AES-256-GCM, restores to a scratch DB, and verifies counts & integrity', async () => {
    const sourceDb = mongoCtx.connection.db!;
    await sourceDb.collection('users').insertOne({ email: 'ops@kconnect.test', role: 'admin' });
    await sourceDb.collection('tickets').insertMany([
      { code: 'KC-000001', subject: 'Billing help', status: 'open' },
      { code: 'KC-000002', subject: 'Login issue', status: 'resolved' },
    ]);
    await sourceDb
      .collection('ticket_messages')
      .insertOne({ ticket_code: 'KC-000001', content: 'Please resend my invoice' });

    const snapshot = await exportLogicalSnapshot(sourceDb, ['users', 'tickets', 'ticket_messages']);
    expect(snapshot.counts).toEqual({ users: 1, tickets: 2, ticket_messages: 1 });

    // Encrypt and decrypt round-trip (rejects wrong key)
    const key = randomBytes(32);
    const wrongKey = randomBytes(32);
    const encrypted = encryptBackupPayload(Buffer.from(JSON.stringify(snapshot), 'utf8'), key);
    expect(() => decryptBackupPayload(encrypted, wrongKey)).toThrow();

    const decrypted = JSON.parse(
      decryptBackupPayload(encrypted, key).toString('utf8'),
    ) as LogicalBackupSnapshot;

    // Restore into isolated scratch database and verify exact counts + sample message
    const scratchConn = await mongoose
      .createConnection(mongoCtx.uri, { dbName: `${mongoCtx.dbName}_scratch_restore` })
      .asPromise();
    try {
      const result = await restoreLogicalSnapshotAndVerify(scratchConn.db!, decrypted);
      expect(result.ok).toBe(true);
      expect(result.mismatches).toEqual([]);
      expect(result.restoredCounts).toEqual({ users: 1, tickets: 2, ticket_messages: 1 });

      const sampleMsg = await scratchConn
        .db!.collection('ticket_messages')
        .findOne({ ticket_code: 'KC-000001' });
      expect(sampleMsg?.content).toBe('Please resend my invoice');
    } finally {
      await scratchConn.dropDatabase();
      await scratchConn.close();
    }
  });
});
