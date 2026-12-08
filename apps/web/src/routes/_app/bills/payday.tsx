import { formatPence } from "@pa/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import { Check, ChevronLeft } from "lucide-react";
import { toast } from "sonner";
import { z } from "zod";
import { MarkPaidButton } from "@/components/mark-paid-button";
import { EmptyState, Page } from "@/components/page";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { api, unwrap } from "@/lib/api";
import { formatDay } from "@/lib/format";
import { paydayQuery, refreshBillData } from "@/lib/queries";

export const Route = createFileRoute("/_app/bills/payday")({
  validateSearch: z.object({ which: z.enum(["current", "next"]).default("current") }),
  component: PaydayPlan,
});

const longDay = (iso: string) =>
  new Intl.DateTimeFormat("en-GB", {
    weekday: "short",
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  }).format(new Date(`${iso}T00:00:00Z`));

function PaydayPlan() {
  const { which } = Route.useSearch();
  const plan = useQuery(paydayQuery(which));
  const queryClient = useQueryClient();

  const cover = useMutation({
    mutationFn: async (v: { accountId: string; periodStart: string; covered: boolean }) =>
      unwrap(await api.payday.cover.$post({ json: v })),
    onSuccess: () => refreshBillData(queryClient),
    onError: (err) => toast.error(err.message),
  });

  return (
    <Page title="Payday plan" intro="What to move into each account so every bill is covered.">
      <Link to="/bills" className="text-muted-foreground inline-flex items-center gap-1 text-sm">
        <ChevronLeft className="size-4" aria-hidden /> Bills
      </Link>

      <div className="bg-muted grid grid-cols-2 gap-1 rounded-full p-1 text-sm" role="tablist">
        {(["current", "next"] as const).map((w) => (
          <Link
            key={w}
            to="/bills/payday"
            search={{ which: w }}
            role="tab"
            aria-selected={which === w}
            className={`rounded-full px-3 py-1.5 text-center ${which === w ? "bg-background font-medium shadow-sm" : "text-muted-foreground"}`}
          >
            {w === "current" ? "This pay period" : "Next pay period"}
          </Link>
        ))}
      </div>

      {plan.isPending ? (
        <p className="text-muted-foreground text-sm">Loading…</p>
      ) : plan.isError ? (
        <p className="text-destructive text-sm">Couldn't work out the plan. Please try again.</p>
      ) : (
        <>
          <p className="text-muted-foreground text-sm">
            Payday {longDay(plan.data.period.start)} up to the next on{" "}
            {longDay(plan.data.period.end)}:{" "}
            <span className="text-foreground font-medium">{formatPence(plan.data.totalPence)}</span>{" "}
            in all.
          </p>

          {plan.data.accounts.length === 0 && (
            <EmptyState>Nothing leaves your accounts in this pay period.</EmptyState>
          )}

          {plan.data.accounts.map((a) => (
            <Card key={a.accountId}>
              <CardHeader className="flex items-start justify-between gap-2">
                <div className="grid gap-1">
                  <CardTitle>{a.name}</CardTitle>
                  <span className="text-2xl font-semibold tabular-nums">
                    {formatPence(a.totalPence)}
                  </span>
                </div>
                <Button
                  size="sm"
                  variant={a.covered ? "secondary" : "outline"}
                  aria-pressed={a.covered}
                  disabled={cover.isPending}
                  onClick={() =>
                    cover.mutate({
                      accountId: a.accountId,
                      periodStart: plan.data.period.start,
                      covered: !a.covered,
                    })
                  }
                >
                  {a.covered ? (
                    <>
                      <Check aria-hidden /> Covered
                    </>
                  ) : (
                    "Mark covered"
                  )}
                </Button>
              </CardHeader>
              <CardContent>
                <ul className="grid gap-2 text-sm">
                  {a.bills.map((b) => {
                    const left = b.dueOn < plan.data.today;
                    return (
                      <li key={b.eventId} className="flex items-center justify-between gap-2">
                        <Link
                          to="/bills/$billId"
                          params={{ billId: b.billId }}
                          className={`grid ${left ? "text-muted-foreground" : ""}`}
                        >
                          <span>{b.name}</span>
                          <span className="text-muted-foreground text-xs">
                            {left ? "Left " : ""}
                            {formatDay(b.dueOn, plan.data.today)}
                            {b.dueOn !== b.nominalOn && " (moved)"}
                          </span>
                        </Link>
                        <div className="flex items-center gap-2">
                          {b.method === "manual" && (
                            <MarkPaidButton
                              eventId={b.eventId}
                              name={b.name}
                              paid={b.status === "paid"}
                            />
                          )}
                          <span className="tabular-nums">{formatPence(b.amountPence)}</span>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              </CardContent>
            </Card>
          ))}
        </>
      )}
    </Page>
  );
}
