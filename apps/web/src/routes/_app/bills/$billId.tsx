import { type BillUpdate, changePhrase, formatPence, previousAmount } from "@pa/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { ChevronLeft } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { BillForm } from "@/components/bill-form";
import { MarkPaidButton } from "@/components/mark-paid-button";
import { EmptyState, Page } from "@/components/page";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { api, unwrap } from "@/lib/api";
import { describeSchedule, formatDay, formatInstant, METHOD_LABELS } from "@/lib/format";
import { accountsQuery, billQuery, refreshBillData } from "@/lib/queries";

export const Route = createFileRoute("/_app/bills/$billId")({ component: BillScreen });

function BillScreen() {
  const { billId } = Route.useParams();
  const detail = useQuery(billQuery(billId));
  const accounts = useQuery(accountsQuery);
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [editing, setEditing] = useState(false);

  const refresh = () => refreshBillData(queryClient);

  const update = useMutation({
    mutationFn: async (patch: BillUpdate) =>
      unwrap(await api.bills[":id"].$patch({ param: { id: billId }, json: patch })),
    onSuccess: async () => {
      setEditing(false);
      await refresh();
    },
    onError: (err) => toast.error(err.message),
  });

  const remove = useMutation({
    mutationFn: async () => unwrap(await api.bills[":id"].$delete({ param: { id: billId } })),
    onSuccess: async () => {
      queryClient.removeQueries({ queryKey: billQuery(billId).queryKey });
      await refresh();
      toast.success("Bill removed.");
      await navigate({ to: "/bills" });
    },
    onError: (err) => toast.error(err.message),
  });

  const back = (
    <Link to="/bills" className="text-muted-foreground inline-flex items-center gap-1 text-sm">
      <ChevronLeft className="size-4" aria-hidden /> Bills
    </Link>
  );

  if (detail.isPending) {
    return (
      <Page title="Bill">
        {back}
        <p className="text-muted-foreground text-sm">Loading…</p>
      </Page>
    );
  }
  if (detail.isError) {
    return (
      <Page title="Bill">
        {back}
        <EmptyState>
          {detail.error.message === "Bill not found."
            ? "This bill isn't here any more."
            : "Couldn't load this bill. Please try again."}
        </EmptyState>
      </Page>
    );
  }

  const { bill, account, events, amountHistory, today } = detail.data;
  const changedFrom = previousAmount(amountHistory, new Date());
  const next = events[0];

  if (editing && accounts.data) {
    return (
      <Page title={`Edit ${bill.name}`}>
        <Button
          variant="link"
          className="justify-self-start px-0"
          onClick={() => setEditing(false)}
        >
          <ChevronLeft aria-hidden /> Cancel
        </Button>
        <BillForm
          accounts={accounts.data}
          initial={bill}
          submitLabel="Save changes"
          busy={update.isPending}
          onSubmit={(b) => update.mutate(b)}
        />
      </Page>
    );
  }

  return (
    <Page title={bill.name}>
      {back}

      <Card>
        <CardContent className="grid gap-3">
          <div className="flex items-baseline justify-between gap-2">
            <span className="text-3xl font-semibold tabular-nums">
              {formatPence(bill.amountPence, bill.currency)}
            </span>
            {!bill.active && <Badge variant="secondary">Paused</Badge>}
          </div>
          {changedFrom !== null && (
            <p className="text-sm">
              {changePhrase(bill.amountPence, changedFrom, bill.currency).replace(/^./, (c) =>
                c.toUpperCase(),
              )}{" "}
              recently. Worth checking the account has enough for it.
            </p>
          )}
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
            <dt className="text-muted-foreground">From</dt>
            <dd>{account?.name ?? "—"}</dd>
            <dt className="text-muted-foreground">When</dt>
            <dd>{describeSchedule(bill)}</dd>
            <dt className="text-muted-foreground">Paid by</dt>
            <dd>{METHOD_LABELS[bill.method]}</dd>
            {next && (
              <>
                <dt className="text-muted-foreground">Next</dt>
                <dd className="font-medium">{formatDay(next.dueOn, today)}</dd>
              </>
            )}
          </dl>
          {bill.notes && <p className="text-muted-foreground text-sm">{bill.notes}</p>}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Coming up</CardTitle>
        </CardHeader>
        <CardContent>
          {events.length === 0 ? (
            <p className="text-muted-foreground text-sm">
              {!bill.active
                ? "Paused, so nothing is planned."
                : bill.frequency === "once"
                  ? "This one-off payment has gone. Nothing more to plan."
                  : "Nothing in the next year."}
            </p>
          ) : (
            <ul className="grid gap-2 text-sm">
              {events.map((e) => (
                <li key={e.id} className="flex items-center justify-between gap-2">
                  <span>
                    {formatDay(e.dueOn, today)}
                    {e.dueOn !== e.nominalOn && (
                      <span className="text-muted-foreground">
                        {" "}
                        · moved from {formatDay(e.nominalOn, today)}
                      </span>
                    )}
                  </span>
                  <span className="flex items-center gap-2">
                    {bill.method === "manual" && (
                      <MarkPaidButton eventId={e.id} name={bill.name} paid={e.status === "paid"} />
                    )}
                    {e.status === "covered" && (
                      <span className="text-muted-foreground text-xs">covered</span>
                    )}
                    <span className="tabular-nums">
                      {formatPence(e.amountPence, bill.currency)}
                    </span>
                  </span>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Amount history</CardTitle>
        </CardHeader>
        <CardContent>
          <ul className="grid gap-2 text-sm">
            {amountHistory.map((h, i) => (
              <li key={h.id} className="flex justify-between gap-2">
                <span className="text-muted-foreground">
                  {i === amountHistory.length - 1 ? "Added" : "Changed"}{" "}
                  {formatInstant(h.changedAt)}
                </span>
                <span className="tabular-nums">{formatPence(h.amountPence, bill.currency)}</span>
              </li>
            ))}
          </ul>
        </CardContent>
      </Card>

      <div className="grid gap-2">
        <Button onClick={() => setEditing(true)} disabled={!accounts.data}>
          Edit
        </Button>
        <Button
          variant="outline"
          disabled={update.isPending}
          onClick={() => update.mutate({ active: !bill.active })}
        >
          {bill.active ? "Pause this bill" : "Resume this bill"}
        </Button>
        <AlertDialog>
          <AlertDialogTrigger asChild>
            <Button variant="ghost">Remove</Button>
          </AlertDialogTrigger>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>Remove {bill.name}?</AlertDialogTitle>
              <AlertDialogDescription>
                Its upcoming dates and amount history go too. If it's only stopped for a while,
                pausing keeps them.
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>Keep it</AlertDialogCancel>
              <AlertDialogAction variant="destructive" onClick={() => remove.mutate()}>
                Remove
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </div>
    </Page>
  );
}
