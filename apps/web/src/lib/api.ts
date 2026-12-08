import type { AppType } from "@pa/server/app";
import { hc } from "hono/client";

/** Typed RPC client. Same origin: /api is proxied by Vite in dev and served by the server in prod. */
export const api = hc<AppType>(window.location.origin).api;

/** Thrown by `unwrap` so TanStack Query (and the 401 handler) can see the HTTP status. */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

/** Turns a non-OK response into an ApiError; otherwise returns the typed JSON body. */
export async function unwrap<T>(res: { ok: boolean; status: number; json(): Promise<T> }) {
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as { error?: string } | null;
    throw new ApiError(res.status, body?.error ?? `Request failed (${res.status})`);
  }
  return res.json();
}
