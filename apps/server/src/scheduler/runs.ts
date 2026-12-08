import * as Sentry from "@sentry/bun";
import { and, desc, eq, lt } from "drizzle-orm";
import type { Executor } from "../db/client";
import { schedulerRuns } from "../db/schema";

/** The tick runs every 5 minutes; three missed in a row counts as "late". */
export const TICK_EVERY_MINUTES = 5;
export const LATE_AFTER_MINUTES = 15;

/** Runs a job and logs it in scheduler_runs (rule 5): started, then succeeded or failed. */
export async function recordRun<T>(db: Executor, job: string, fn: () => Promise<T>): Promise<T> {
  const [run] = await db.insert(schedulerRuns).values({ job }).returning({ id: schedulerRuns.id });
  if (!run) throw new Error("Couldn't log the scheduler run");
  try {
    const result = await fn();
    await db
      .update(schedulerRuns)
      .set({ status: "succeeded", finishedAt: new Date() })
      .where(eq(schedulerRuns.id, run.id));
    return result;
  } catch (err) {
    await db
      .update(schedulerRuns)
      .set({
        status: "failed",
        finishedAt: new Date(),
        error: err instanceof Error ? err.message : String(err),
      })
      .where(eq(schedulerRuns.id, run.id));
    Sentry.captureException(err, { tags: { job } });
    throw err;
  }
}

/** When `job` last finished successfully, or null if it never has. */
export async function lastSuccess(db: Executor, job: string): Promise<Date | null> {
  const [row] = await db
    .select({ finishedAt: schedulerRuns.finishedAt })
    .from(schedulerRuns)
    .where(and(eq(schedulerRuns.job, job), eq(schedulerRuns.status, "succeeded")))
    .orderBy(desc(schedulerRuns.startedAt))
    .limit(1);
  return row?.finishedAt ?? null;
}

export type SchedulerHealth = {
  /** Last successful tick, or null before the first one. */
  lastTickAt: Date | null;
  /** True when ticks are arriving on time. */
  healthy: boolean;
};

export async function schedulerHealth(db: Executor, now: Date): Promise<SchedulerHealth> {
  const lastTickAt = await lastSuccess(db, "tick");
  const healthy =
    lastTickAt !== null && now.getTime() - lastTickAt.getTime() <= LATE_AFTER_MINUTES * 60_000;
  return { lastTickAt, healthy };
}

/**
 * Surfaces missed runs (rule 5): if the previous successful tick was too long ago (the server
 * was down, or ticks were failing), log it and tell Sentry. Returns the gap in minutes, if any.
 */
export async function reportMissedTicks(db: Executor, now: Date): Promise<number | null> {
  const last = await lastSuccess(db, "tick");
  if (!last) return null;
  const gapMinutes = Math.floor((now.getTime() - last.getTime()) / 60_000);
  if (gapMinutes <= LATE_AFTER_MINUTES) return null;
  const message = `Scheduler missed about ${Math.floor(gapMinutes / TICK_EVERY_MINUTES)} ticks (last success ${last.toISOString()})`;
  console.warn(message);
  Sentry.captureMessage(message, "warning");
  return gapMinutes;
}

/** Keeps the run log small: drops entries older than `days`. */
export async function pruneRuns(db: Executor, now: Date, days = 60) {
  const cutoff = new Date(now.getTime() - days * 24 * 60 * 60 * 1000);
  const rows = await db
    .delete(schedulerRuns)
    .where(lt(schedulerRuns.startedAt, cutoff))
    .returning({ id: schedulerRuns.id });
  return rows.length;
}

/**
 * Tells healthchecks.io (or similar) the tick ran, or failed. It alerts you when pings stop,
 * which catches the server being down too. Never throws: a ping problem mustn't fail the tick.
 */
export async function pingHealthcheck(
  url: string,
  outcome: "success" | "fail",
  fetchFn: typeof fetch = fetch,
) {
  if (!url) return;
  try {
    await fetchFn(outcome === "fail" ? `${url.replace(/\/$/, "")}/fail` : url, {
      method: "POST",
      signal: AbortSignal.timeout(10_000),
    });
  } catch (err) {
    console.warn("Healthcheck ping failed", err);
  }
}
