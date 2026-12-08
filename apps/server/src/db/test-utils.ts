import { sql } from "drizzle-orm";
import { createDb } from "./client";
import { runMigrations } from "./migrate";

export const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL;

/** Drops everything in the test database and re-applies all migrations. Test DB only. */
export async function resetTestDatabase(url: string) {
  if (!/pa_test/.test(url)) throw new Error(`Refusing to reset a non-test database: ${url}`);
  const { db, pool } = createDb(url);
  try {
    await db.execute(sql`drop schema if exists drizzle cascade`);
    await db.execute(sql`drop schema if exists pgboss cascade`);
    await db.execute(sql`drop schema if exists public cascade`);
    await db.execute(sql`create schema public`);
  } finally {
    await pool.end();
  }
  await runMigrations(url);
}
