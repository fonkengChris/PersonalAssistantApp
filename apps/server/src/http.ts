import { DEFAULTS, localToday } from "@pa/shared";
import type { Context } from "hono";
import { userSettings } from "./db/schema";
import type { Scoped } from "./db/scoped";
import type { Pusher } from "./push";

export type AppEnv = {
  Variables: {
    user: { id: string; name: string; email: string; role: "admin" | "user" };
    /** Data access for the signed-in user only (rule 4). */
    scoped: Scoped;
    /** The current instant for this request (injectable so tests can fix the clock). */
    now: Date;
    /** Web Push sender, or null when VAPID keys aren't configured. */
    pusher: Pusher | null;
  };
};

/** Today's date in the signed-in user's time zone. */
export async function userToday(c: Context<AppEnv>) {
  const settings = await c.var.scoped.findOne(userSettings);
  return localToday(c.var.now, settings?.timeZone ?? DEFAULTS.timeZone);
}

/** True for a Postgres unique-constraint violation (Drizzle may wrap the driver error). */
export function isUniqueViolation(err: unknown): boolean {
  for (let e: unknown = err; e && typeof e === "object"; e = (e as { cause?: unknown }).cause) {
    if ((e as { code?: string }).code === "23505") return true;
  }
  return false;
}
