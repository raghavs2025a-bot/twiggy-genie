import {
  Pool,
  type PoolClient,
  type QueryResult,
  type QueryResultRow,
} from "pg";

declare global {
  var __twiggyPgPool: Pool | undefined;
}

function getPool(): Pool {
  if (!globalThis.__twiggyPgPool) {
    const connectionString = process.env.DATABASE_URL;
    if (!connectionString) {
      throw new Error("DATABASE_URL is not configured");
    }
    globalThis.__twiggyPgPool = new Pool({
      connectionString,
      max: 5,
    });
  }
  return globalThis.__twiggyPgPool;
}

export async function query<T extends QueryResultRow = QueryResultRow>(
  text: string,
  params?: unknown[]
): Promise<QueryResult<T>> {
  return getPool().query<T>(text, params);
}

/**
 * Runs a callback inside a Postgres transaction (BEGIN / COMMIT / ROLLBACK).
 * Used for cart updates, order placement (row-locked single-use previews), and cancellations.
 */
export async function withTransaction<T>(
  fn: (client: PoolClient) => Promise<T>
): Promise<T> {
  const client = await getPool().connect();
  try {
    await client.query("BEGIN");
    const result = await fn(client);
    await client.query("COMMIT");
    return result;
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}
