import { changePhrase, daysBetween, formatPence } from "@pa/shared";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import { MarkPaidButton } from "@/components/mark-paid-button";
import { EmptyState, Page } from "@/components/page";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { formatDay } from "@/lib/format";
import { paydayQuery, upcomingBillsQuery } from "@/lib/queries";

export const Route = createFileRoute("/_app/")({ component: Today });

function Today() {
  const { session } = Route.useRouteContext();
  const firstName = session.user.name.split(" ")[0];
  return (
    <Page title={`Hello, ${firstName}`} intro="Here's what today looks like.">
      <PaydaySoon />
      <LeavingSoon />
      <EmptyState>
        Calls and texts with your people will show up here once you've added them.
      </EmptyState>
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
      className="bg-muted hover:bg-muted/70 block rounded-xl px-4 py-3 text-sm"
    >
      <span className="font-medium">
        {isPayday ? "It's payday." : `Payday is ${formatDay(period.end, today).toLowerCase()}.`}
      </span>{" "}
      <span className="text-muted-foreground">See what to move into each account.</span>
    </Link>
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
    <Card>
      <CardHeader>
        <CardTitle>Leaving in the next 7 days</CardTitle>
        <CardDescription>{formatPence(total)} in all.</CardDescription>
      </CardHeader>
      <CardContent>
        <ul className="grid gap-3 text-sm">
          {events.map((e) => {
            const overdue = e.dueOn < today;
            return (
              <li key={e.eventId} className="flex items-center justify-between gap-2">
                <Link to="/bills/$billId" params={{ billId: e.billId }} className="grid min-w-0">
                  <span className="truncate">{e.name}</span>
                  <span
                    className={`text-xs ${overdue ? "text-destructive" : "text-muted-foreground"}`}
                  >
                    {overdue ? "Was due " : ""}
                    {formatDay(e.dueOn, today)} · {e.accountName}
                    {e.status === "covered" && " · covered"}
                  </span>
                </Link>
                <div className="flex items-center gap-2">
                  {e.method === "manual" && (
                    <MarkPaidButton eventId={e.eventId} name={e.name} paid={e.status === "paid"} />
                  )}
                  <div className="grid justify-items-end">
                    <span className="tabular-nums">{formatPence(e.amountPence, e.currency)}</span>
                    {e.previousAmountPence !== null && (
                      <span className="text-muted-foreground text-xs">
                        {changePhrase(e.amountPence, e.previousAmountPence, e.currency)}
                      </span>
                    )}
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      </CardContent>
    </Card>
  );
}
