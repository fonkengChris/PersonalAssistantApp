import * as Sentry from "@sentry/bun";
import { PgBoss } from "pg-boss";
import { refreshBankHolidays } from "../bank-holidays";
import { syncAllBillEvents } from "../bills/sync-all";
import type { Executor } from "../db/client";
import type { Pusher } from "../push";
import { runBillReminders } from "../reminders/bill-reminders";
import { runPeopleReminders } from "../reminders/people-reminders";
import { runTodoReminders } from "../reminders/todo-reminders";
import { type DigestDeps, runWeeklyDigests } from "../reminders/weekly-digest";
import { pingHealthcheck, pruneRuns, recordRun, reportMissedTicks } from "./runs";

/**
 * The scheduler: pg-boss keeps its jobs in Postgres (schema `pgboss`), so schedules survive
 * restarts and each cron occurrence becomes exactly one job even with several servers running.
 * Every queue is a singleton (no overlapping runs of the same job), and every run is logged in
 * scheduler_runs. Sending exactly once is still guaranteed by reminders_sent, not by pg-boss.
 */
export const JOBS = {
  /** Every 5 minutes: bill reminders, payday, slot reminders, to-dos, the Sunday plan and email. */
  tick: "tick",
  /** Nightly: roll bill events forward, prune the run log. */
  nightly: "nightly",
  /** Weekly: refresh UK bank holidays from GOV.UK, then re-date bill events. */
  holidays: "refresh-bank-holidays",
} as const;

export type SchedulerDeps = {
  connectionString: string;
  db: Executor;
  /** Null when push isn't configured: the tick still runs and logs, but sends nothing. */
  pusher: Pusher | null;
  /** Null when email isn't configured: no Sunday digest. */
  digest?: DigestDeps | null;
  /** healthchecks.io ping URL for the tick; empty = no pings. */
  healthcheckUrl?: string;
  clock?: () => Date;
  /** How often idle workers look for jobs. Tests shorten it. */
  pollingIntervalSeconds?: number;
};

/** The work each job does, separate from pg-boss so tests can call it directly. */
export function jobHandlers({
  db,
  pusher,
  digest = null,
  healthcheckUrl = "",
  clock = () => new Date(),
}: SchedulerDeps) {
  return {
    async tick() {
      const now = clock();
      try {
        const result = await recordRun(db, JOBS.tick, async () => {
          await reportMissedTicks(db, now);
          const push = pusher ? await runBillReminders(db, pusher, now) : null;
          const people = pusher ? await runPeopleReminders(db, pusher, now) : null;
          const todos = pusher ? await runTodoReminders(db, pusher, now) : null;
          const email = digest ? await runWeeklyDigests(db, digest, now) : null;
          return { push, people, todos, email };
        });
        await pingHealthcheck(healthcheckUrl, "success");
        return result;
      } catch (err) {
        await pingHealthcheck(healthcheckUrl, "fail");
        throw err;
      }
    },
    nightly: () =>
      recordRun(db, JOBS.nightly, async () => {
        const now = clock();
        const events = await syncAllBillEvents(db, now);
        const pruned = await pruneRuns(db, now);
        return { ...events, pruned };
      }),
    holidays: () =>
      recordRun(db, JOBS.holidays, async () => {
        const cached = await refreshBankHolidays(db);
        const events = await syncAllBillEvents(db, clock());
        return { cached, ...events };
      }),
  };
}

export async function startScheduler(deps: SchedulerDeps) {
  const handlers = jobHandlers(deps);
  const boss = new PgBoss({
    connectionString: deps.connectionString,
    schema: "pgboss",
    application_name: "pa-scheduler",
    options: "-c TimeZone=UTC",
  });
  boss.on("error", (err) => {
    console.error("Scheduler error", err);
    Sentry.captureException(err);
  });
  await boss.start();

  // Ticks aren't retried: the next one is 5 minutes away and catches up anyway.
  await boss.createQueue(JOBS.tick, { policy: "singleton", retryLimit: 0, expireInSeconds: 240 });
  await boss.createQueue(JOBS.nightly, {
    policy: "singleton",
    retryLimit: 3,
    retryDelay: 300,
    expireInSeconds: 1800,
  });
  await boss.createQueue(JOBS.holidays, {
    policy: "singleton",
    retryLimit: 5,
    retryDelay: 600,
    retryBackoff: true,
    expireInSeconds: 600,
  });

  await boss.schedule(JOBS.tick, "*/5 * * * *", null, { tz: "UTC" });
  // Daily jobs run once on start-up if the server was down at their time.
  await boss.schedule(JOBS.nightly, "15 3 * * *", null, { tz: "Europe/London", missed: "once" });
  await boss.schedule(JOBS.holidays, "30 3 * * 1", null, {
    tz: "Europe/London",
    missed: "once",
  });

  const work = { pollingIntervalSeconds: deps.pollingIntervalSeconds ?? 2 };
  await boss.work(JOBS.tick, work, async () => handlers.tick());
  await boss.work(JOBS.nightly, work, async () => handlers.nightly());
  await boss.work(JOBS.holidays, work, async () => handlers.holidays());

  return {
    boss,
    /** Finishes running jobs (up to 10 s), then disconnects. */
    stop: () => boss.stop({ graceful: true, timeout: 10_000 }),
  };
}
