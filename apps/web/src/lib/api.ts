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

type Res = { ok: boolean; status: number; json(): Promise<unknown> };
/** The body type of a response union, leaving out members known to be errors (4xx/5xx). */
type OkBody<R extends Res> = R extends unknown
  ? R["ok"] extends false
    ? never
    : Awaited<ReturnType<R["json"]>>
  : never;

/** Turns a non-OK response into an ApiError; otherwise returns the typed JSON body. */
export async function unwrap<R extends Res>(res: R): Promise<OkBody<R>> {
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as { error?: unknown } | null;
    // Our errors carry a sentence; zValidator's 400s carry a Zod error object instead.
    const message =
      typeof body?.error === "string"
        ? body.error
        : res.status === 400
          ? "Some details need another look."
          : `Request failed (${res.status})`;
    throw new ApiError(res.status, message);
  }
  return (await res.json()) as OkBody<R>;
}
