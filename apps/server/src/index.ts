import { createApp } from "./app";
import { createAuth } from "./auth";
import { createDb } from "./db/client";
import { parseEnv } from "./env";

const env = parseEnv(); // throws, listing every problem, if the environment is incomplete
const { db } = createDb(env.DATABASE_URL);
const auth = createAuth(db, env);
const app = createApp({ db, auth });

console.log(`Server listening on http://localhost:${env.PORT} (${env.NODE_ENV})`);

export default { port: env.PORT, fetch: app.fetch };
