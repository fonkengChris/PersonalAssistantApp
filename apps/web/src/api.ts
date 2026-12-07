import type { AppType } from "@pa/server/app";
import { hc } from "hono/client";

/** Typed RPC client. Same origin: /api is proxied by Vite in dev and served by the server in prod. */
export const api = hc<AppType>(window.location.origin).api;
