import pg from "pg";
import { env } from "./env";
import { SCHEMA_SQL } from "./schema";

const globalForDb = globalThis as unknown as { __pool?: pg.Pool };

export function pool(): pg.Pool {
  if (!globalForDb.__pool) {
    globalForDb.__pool = new pg.Pool({ connectionString: env.databaseUrl, max: 10 });
  }
  return globalForDb.__pool;
}

export async function query<T extends pg.QueryResultRow = pg.QueryResultRow>(
  text: string,
  params: unknown[] = [],
): Promise<T[]> {
  const result = await pool().query<T>(text, params);
  return result.rows;
}

export async function queryOne<T extends pg.QueryResultRow = pg.QueryResultRow>(
  text: string,
  params: unknown[] = [],
): Promise<T | undefined> {
  return (await query<T>(text, params))[0];
}

/** Applies the schema. Safe to run on every start and from several replicas at once. */
export async function migrate(): Promise<void> {
  const client = await pool().connect();
  try {
    await client.query("SELECT pg_advisory_lock(823471)");
    await client.query(SCHEMA_SQL);
  } finally {
    await client.query("SELECT pg_advisory_unlock(823471)").catch(() => {});
    client.release();
  }
}
