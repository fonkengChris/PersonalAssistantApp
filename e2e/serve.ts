/**
 * Starts the real server for end-to-end tests on a freshly reset database (whose name must
 * contain "pa_test", like the unit tests' one). Creates the database if it isn't there.
 */
import { createDb } from "../apps/server/src/db/client";
import { resetTestDatabase } from "../apps/server/src/db/test-utils";

const url = process.env.DATABASE_URL ?? "";
const name = url.match(/^postgres(?:ql)?:\/\/[^/]*\/([^?]+)/)?.[1];
if (!name || !/pa_test/.test(name)) throw new Error(`Not an e2e test database: ${url}`);

const { pool: admin } = createDb(url.replace(`/${name}`, "/postgres"));
const { rowCount } = await admin.query("select 1 from pg_database where datname = $1", [name]);
if (!rowCount) await admin.query(`create database "${name}"`);
await admin.end();

await resetTestDatabase(url);
const { default: server } = await import("../apps/server/src/index");
Bun.serve(server);
