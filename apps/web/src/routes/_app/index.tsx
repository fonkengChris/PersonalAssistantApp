import { changePhrase, daysBetween, formatPence } from "@pa/shared";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import { Moon } from "lucide-react";
import { MarkPaidButton } from "@/components/mark-paid-button";
import { Page } from "@/components/page";
import { TodayPeople } from "@/components/plan";
import { formatDay } from "@/lib/format";
import { paydayQuery, upcomingBillsQuery } from "@/lib/queries";

export const Route = createFileRoute("/_app/")({ component: Today });

function Today() {
  const { session } = Route.useRouteContext();
  const firstName = session.user.name.split(" ")[0];
  return (
    <Page title={`Hello, ${firstName}`} intro="Here's what today looks like.">
      <TodayPeople />
      <PaydaySoon />
      <LeavingSoon />
    </Page>
  );
}

/** A nudge in the few days before payday (and on the day), linking to the plan. */
function PaydaySoon() {
  const current = useQuery(paydayQuery("current"));
  if (!current.data) return null;
  const { today, period } = current.data;
  const isPayday = period.start === today;
  const daysToNext = daysBetween(today, period.end);
  if (!isPayday && daysToNext > 3) return null;
  return (
    <Link
      to="/bills/payday"
      search={{ which: isPayday ? "current" : "next" }}
      className="bg-night text-night-foreground border-night-edge flex items-start gap-3 rounded-3xl border p-4"
    >
      <Moon className="text-marigold-soft mt-0.5 size-5 shrink-0" aria-hidden />
      <span>
        <span className="font-bold">
          {isPayday ? "It's payday." : `Payday is ${formatDay(period.end, today).toLowerCase()}.`}
        </span>{" "}
        <span className="text-marigold-soft underline">See what to move into each account</span>
      </span>
    </Link>
  );
}

/** "Thu" over "10": the day a bill leaves, for the left of each row. */
function DayTile({ date, today }: { date: string; today: string }) {
  const d = new Date(`${date}T00:00:00Z`);
  const diff = daysBetween(today, date);
  const top =
    diff === 0
      ? "Today"
      : new Intl.DateTimeFormat("en-GB", { weekday: "short", timeZone: "UTC" }).format(d);
  return (
    <span className="bg-muted grid size-12 shrink-0 place-items-center content-center rounded-2xl leading-tight">
      <span className="text-xs">{top}</span>
      <span className="font-heading text-lg font-extrabold">{d.getUTCDate()}</span>
    </span>
  );
}

function LeavingSoon() {
  const upcoming = useQuery(upcomingBillsQuery);
  if (upcoming.isPending || upcoming.isError) return null;
  const { today, events } = upcoming.data;
  if (events.length === 0) return null;
  const total = events
    .filter((e) => e.dueOn >= today && e.status !== "paid")
    .reduce((n, e) => n + e.amountPence, 0);

  return (
    <section aria-labelledby="leaving-heading" className="grid gap-3">
      <div className="flex items-baseline justify-between gap-3">
        <h2 id="leaving-heading" className="text-xl font-bold">
          Leaving in the next 7 days
        </h2>
        <span className="font-heading text-xl font-extrabold tabular-nums">
          <span className="sr-only">In all, </span>
          {formatPence(total)}
        </span>
      </div>
      <ul className="bg-card divide-y rounded-3xl px-4">
        {events.map((e) => {
          const overdue = e.dueOn < today;
          return (
            <li key={e.eventId} className="flex items-center gap-3 py-3">
              <DayTile date={e.dueOn} today={today} />
              <Link
                to="/bills/$billId"
                params={{ billId: e.billId }}
                className="grid min-w-0 flex-1"
              >
                <span className="truncate font-bold">{e.name}</span>
                <span
                  className={`text-sm ${overdue ? "text-destructive" : "text-muted-foreground"}`}
                >
                  {overdue ? `Was due ${formatDay(e.dueOn, today).toLowerCase()}, from ` : "from "}
                  {e.accountName}
                  {e.status === "covered" && ", covered"}
                </span>
              </Link>
              <div className="flex items-center gap-2">
                {e.method === "manual" && (
                  <MarkPaidButton eventId={e.eventId} name={e.name} paid={e.status === "paid"} />
                )}
                <div className="grid justify-items-end">
                  <span className="tabular-nums">{formatPence(e.amountPence, e.currency)}</span>
                  {e.previousAmountPence !== null && (
                    <span
                      className={`text-xs ${e.amountPence > e.previousAmountPence ? "text-destructive" : "text-muted-foreground"}`}
                    >
                      {changePhrase(e.amountPence, e.previousAmountPence, e.currency)}
                    </span>
                  )}
                </div>
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
