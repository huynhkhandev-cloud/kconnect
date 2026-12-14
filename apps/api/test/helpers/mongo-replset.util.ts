import { MongoMemoryReplSet } from 'mongodb-memory-server';
import mongoose, { type Connection } from 'mongoose';
import { ulid } from 'ulid';

export interface TestMongoContext {
  replSet: MongoMemoryReplSet;
  uri: string;
  dbName: string;
  connection: Connection;
  cleanup: () => Promise<void>;
}

/**
 * Starts an in-memory MongoDB replica set (no Docker required) with a unique database per suite.
 */
export async function startTestMongoReplSet(): Promise<TestMongoContext> {
  const replSet = await MongoMemoryReplSet.create({
    replSet: {
      count: 1,
      storageEngine: 'wiredTiger',
    },
  });

  const dbName = `kconnect_test_${ulid().toLowerCase()}`;
  const uri = replSet.getUri();
  const connection = await mongoose.createConnection(uri, { dbName }).asPromise();

  return {
    replSet,
    uri,
    dbName,
    connection,
    cleanup: async () => {
      try {
        await connection.dropDatabase();
      } finally {
        await connection.close();
        await replSet.stop();
      }
    },
  };
}

export async function clearAllCollections(connection: Connection): Promise<void> {
  const collections = connection.collections;
  await Promise.all(Object.values(collections).map((col) => col.deleteMany({})));
}
