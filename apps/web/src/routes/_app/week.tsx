import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useState } from "react";
import { toast } from "sonner";
import { EmptyState, Page } from "@/components/page";
import {
  ItemActionsSheet,
  occurrenceLabel,
  type PlanItem,
  PlanItemRow,
  type PlanOccurrence,
} from "@/components/plan";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { api, unwrap } from "@/lib/api";
import { planQuery } from "@/lib/queries";

export const Route = createFileRoute("/_app/week")({ component: Week });

function Week() {
  const plan = useQuery(planQuery);
  const queryClient = useQueryClient();
  const [acting, setActing] = useState<{ item: PlanItem; occurrence: PlanOccurrence } | null>(null);

  const replan = useMutation({
    mutationFn: async () => unwrap(await api.plan.replan.$post()),
    onSuccess: (data) => {
      queryClient.setQueryData(planQuery.queryKey, data);
      toast.success("Planned afresh. Anyone carried over is still there.");
    },
    onError: (err) => toast.error(err.message),
  });

  const intro = "Who to reach in each of your slots over the next 7 days.";
  if (plan.isPending) {
    return (
      <Page title="This week" intro={intro}>
        <p className="text-muted-foreground text-sm">Getting your plan ready…</p>
      </Page>
    );
  }
  if (plan.isError) {
    return (
      <Page title="This week" intro={intro}>
        <p className="text-destructive text-sm">Couldn't load your plan. Please try again.</p>
      </Page>
    );
  }

  const w = plan.data;
  if (!w.hasSlots) {
    return (
      <Page title="This week" intro={intro}>
        <EmptyState>
          Your plan appears here once you've added your weekly time.{" "}
          <Link to="/settings" className="underline">
            Add it in Settings
          </Link>
        </EmptyState>
      </Page>
    );
  }

  const shown = (o: PlanOccurrence) =>
    o.items.filter((i) => i.status === "planned" || i.status === "done");
  const totals = w.occurrences.flatMap(shown).reduce(
    (t, i) => ({
      calls: t.calls + (i.mode === "call" ? 1 : 0),
      texts: t.texts + (i.mode === "text" ? 1 : 0),
    }),
    { calls: 0, texts: 0 },
  );
  const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

  return (
    <Page title="This week" intro={intro}>
      <div className="flex items-center justify-between gap-2">
        <p className="text-muted-foreground text-sm">
          {plural(totals.calls, "call", "calls")}, {plural(totals.texts, "message", "messages")}
        </p>
        <Button
          variant="outline"
          size="sm"
          disabled={replan.isPending}
          onClick={() => replan.mutate()}
        >
          Re-plan the rest of the week
        </Button>
      </div>

      {w.occurrences.map((o) => {
        const items = shown(o);
        return (
          <Card
            key={o.key}
            className={`gap-0 ${items.length ? "pb-0" : ""} ${o.state === "past" ? "opacity-70" : ""}`}
          >
            <CardHeader className={items.length ? "pb-3" : ""}>
              <CardTitle className="flex items-center gap-2 text-base">
                {occurrenceLabel(o, w.today)}
                {o.state === "now" && <Badge>now</Badge>}
                {o.state === "past" && <Badge variant="secondary">over</Badge>}
              </CardTitle>
              <CardDescription>
                {items.length === 0
                  ? "Nobody planned. Time for yourself, or a bonus catch-up."
                  : o.plannedMinutes > o.lengthMin
                    ? `A full one: ${o.plannedMinutes} min planned for ${o.lengthMin}, with people carried over. Skip anyone who can wait.`
                    : `${o.plannedMinutes} of ${o.lengthMin} min planned`}
              </CardDescription>
            </CardHeader>
            {items.length > 0 && (
              <ul className="divide-y border-t">
                {items.map((i) => (
                  <PlanItemRow
                    key={i.id}
                    item={i}
                    userTimeZone={w.timeZone}
                    actions={o.state !== "past"}
                    onMore={() => setActing({ item: i, occurrence: o })}
                  />
                ))}
              </ul>
            )}
          </Card>
        );
      })}

      <ItemActionsSheet
        item={acting}
        occurrences={w.occurrences}
        today={w.today}
        onClose={() => setActing(null)}
      />
    </Page>
  );
}
