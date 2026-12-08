import { drizzle, type NodePgQueryResultHKT } from "drizzle-orm/node-postgres";
import type { PgDatabase } from "drizzle-orm/pg-core";
import { Pool } from "pg";
import * as schema from "./schema";

/**
 * Creates a pool and Drizzle instance. Sessions run in UTC so `now()` and date maths
 * in SQL agree with what we store (rule 1).
 */
export function createDb(connectionString: string) {
  const pool = new Pool({ connectionString, options: "-c TimeZone=UTC" });
  const db = drizzle(pool, { schema });
  return { db, pool };
}

export type Db = ReturnType<typeof createDb>["db"];

/** The database or a transaction on it: anything queries can run against. */
export type Executor = PgDatabase<NodePgQueryResultHKT, typeof schema>;
