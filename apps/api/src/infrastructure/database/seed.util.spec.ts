import { randomBytes } from 'node:crypto';
import {
  startTestMongoReplSet,
  type TestMongoContext,
} from '../../../test/helpers/mongo-replset.util';
import { PasswordHasherService } from '../../modules/auth/domain/password-hasher.service';
import { runSeed } from './seed.util';

describe('T0.9.1 Demo seed script guard and idempotency', () => {
  jest.setTimeout(60_000);

  let mongo: TestMongoContext;
  const encryptionKey = randomBytes(32).toString('base64');

  beforeAll(async () => {
    mongo = await startTestMongoReplSet();
  });

  afterAll(async () => {
    await mongo.cleanup();
  });

  it('refuses to run when NODE_ENV=production', async () => {
    await expect(
      runSeed({
        uri: mongo.uri,
        dbName: mongo.dbName,
        nodeEnv: 'production',
        appEncryptionKey: encryptionKey,
      }),
    ).rejects.toThrow(/production/i);
  });

  it('seeds demo team, users, memberships, channel and canned responses idempotently', async () => {
    const first = await runSeed({
      uri: mongo.uri,
      dbName: mongo.dbName,
      nodeEnv: 'development',
      appEncryptionKey: encryptionKey,
    });

    expect(first.createdTeam).toBe(true);
    expect(first.createdUsers).toHaveLength(3);
    expect(first.createdMemberships).toBe(2);
    expect(first.createdChannel).toBe(true);
    expect(first.channelPublicToken).toMatch(/^kc_ch_/);
    expect(first.createdCannedResponses).toBe(3);

    // Verify generated password verifies cleanly against stored argon2id hash
    const db = mongo.connection.db!;
    const adminCred = first.createdUsers.find((u) => u.role === 'admin')!;
    const adminDoc = await db.collection('users').findOne({ email: adminCred.email });
    expect(adminDoc).not.toBeNull();
    const hasher = new PasswordHasherService();
    await expect(hasher.verify(String(adminDoc!.password_hash), adminCred.password)).resolves.toBe(
      true,
    );

    // Second run MUST be a complete no-op
    const second = await runSeed({
      uri: mongo.uri,
      dbName: mongo.dbName,
      nodeEnv: 'development',
      appEncryptionKey: encryptionKey,
    });

    expect(second.createdTeam).toBe(false);
    expect(second.createdUsers).toEqual([]);
    expect(second.createdMemberships).toBe(0);
    expect(second.createdChannel).toBe(false);
    expect(second.channelPublicToken).toBeNull();
    expect(second.createdCannedResponses).toBe(0);
  });
});
