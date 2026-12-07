import { drizzle } from "drizzle-orm/node-postgres";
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
