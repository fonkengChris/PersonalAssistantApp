/**
 * Prints the tables and fields Better Auth expects for our config (core + plugins).
 * Run after upgrading Better Auth or adding a plugin, and compare with src/db/schema/auth.ts.
 *   bun run auth:tables
 */
import { getSchema } from "better-auth/db";
import { createAuth } from "../auth";
import { createDb } from "../db/client";
import { parseEnv } from "../env";

const env = parseEnv();
const { db, pool } = createDb(env.DATABASE_URL);
const auth = createAuth(db, env);

type Field = { type: unknown; required?: boolean; unique?: boolean; references?: unknown };
const tables = getSchema(auth.options) as Record<string, { fields: Record<string, Field> }>;
for (const [model, t] of Object.entries(tables)) {
  console.log(model);
  for (const [name, f] of Object.entries(t.fields)) {
    const flags = [
      f.required ? "required" : "optional",
      f.unique && "unique",
      f.references && "fk",
    ];
    console.log(`  ${name}: ${String(f.type)} (${flags.filter(Boolean).join(", ")})`);
  }
}
await pool.end();
