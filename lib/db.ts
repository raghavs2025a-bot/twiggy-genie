import { Pool, type QueryResult, type QueryResultRow } from "pg";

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
