declare module 'migrate-mongo' {
  export const config: {
    set(cfg: Record<string, unknown>): void;
  };
  export const database: {
    connect(): Promise<{ db: import('mongodb').Db; client: import('mongodb').MongoClient }>;
  };
  export function up(
    db: import('mongodb').Db,
    client: import('mongodb').MongoClient,
  ): Promise<string[]>;
  export function down(
    db: import('mongodb').Db,
    client: import('mongodb').MongoClient,
  ): Promise<string[]>;
  export function status(
    db: import('mongodb').Db,
  ): Promise<Array<{ fileName: string; appliedAt: string }>>;
}
