import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import type { mongo } from 'mongoose';

type MongoDb = mongo.Db;

export interface LogicalBackupSnapshot {
  version: 1;
  createdAt: string;
  collections: Record<string, Array<Record<string, unknown>>>;
  counts: Record<string, number>;
  checksumSha256: string;
}

export interface RestoreVerificationResult {
  ok: boolean;
  rtoMs: number;
  expectedCounts: Record<string, number>;
  restoredCounts: Record<string, number>;
  mismatches: string[];
}

export async function exportLogicalSnapshot(
  db: MongoDb,
  collectionNames: string[],
): Promise<LogicalBackupSnapshot> {
  const collections: Record<string, Array<Record<string, unknown>>> = {};
  const counts: Record<string, number> = {};

  for (const name of collectionNames) {
    const docs = await db.collection(name).find({}).sort({ _id: 1 }).toArray();
    collections[name] = docs;
    counts[name] = docs.length;
  }

  const checksumSha256 = createHash('sha256')
    .update(JSON.stringify(collections), 'utf8')
    .digest('hex');

  return {
    version: 1,
    createdAt: new Date().toISOString(),
    collections,
    counts,
    checksumSha256,
  };
}

export function encryptBackupPayload(payload: Buffer, key32Bytes: Buffer): Buffer {
  if (key32Bytes.byteLength !== 32) {
    throw new Error('Backup encryption key must be exactly 32 bytes');
  }
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key32Bytes, iv);
  const encrypted = Buffer.concat([cipher.update(payload), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return Buffer.concat([iv, authTag, encrypted]);
}

export function decryptBackupPayload(ciphertext: Buffer, key32Bytes: Buffer): Buffer {
  if (key32Bytes.byteLength !== 32) {
    throw new Error('Backup encryption key must be exactly 32 bytes');
  }
  if (ciphertext.byteLength < 28) {
    throw new Error('Encrypted backup payload is truncated');
  }
  const iv = ciphertext.subarray(0, 12);
  const authTag = ciphertext.subarray(12, 28);
  const data = ciphertext.subarray(28);
  const decipher = createDecipheriv('aes-256-gcm', key32Bytes, iv);
  decipher.setAuthTag(authTag);
  return Buffer.concat([decipher.update(data), decipher.final()]);
}

export async function restoreLogicalSnapshotAndVerify(
  targetDb: MongoDb,
  snapshot: LogicalBackupSnapshot,
): Promise<RestoreVerificationResult> {
  const startedAt = Date.now();
  const restoredCounts: Record<string, number> = {};
  const mismatches: string[] = [];

  for (const [name, docs] of Object.entries(snapshot.collections)) {
    const col = targetDb.collection(name);
    await col.deleteMany({});
    if (docs.length > 0) {
      await col.insertMany(docs);
    }
    const restoredCount = await col.countDocuments();
    restoredCounts[name] = restoredCount;
    if (restoredCount !== (snapshot.counts[name] ?? 0)) {
      mismatches.push(`${name}: expected ${snapshot.counts[name]}, got ${restoredCount}`);
    }
  }

  return {
    ok: mismatches.length === 0,
    rtoMs: Date.now() - startedAt,
    expectedCounts: snapshot.counts,
    restoredCounts,
    mismatches,
  };
}
