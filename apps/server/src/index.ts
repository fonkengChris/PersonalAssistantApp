import { app } from "./app";
import { env } from "./env"; // validates the environment first; throws if anything is missing

console.log(`Server listening on http://localhost:${env.PORT} (${env.NODE_ENV})`);

export default { port: env.PORT, fetch: app.fetch };
