import { changePhrase, formatPence, monthlyPence } from "@pa/shared";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import { ChevronRight, Plus } from "lucide-react";
import { AddAccountForm } from "@/components/account-form";
import { EmptyState, Page } from "@/components/page";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { describeSchedule, formatDay } from "@/lib/format";
import { accountsQuery, billsQuery } from "@/lib/queries";

export const Route = createFileRoute("/_app/bills/")({ component: Bills });

function Bills() {
  const bills = useQuery(billsQuery);
  const accounts = useQuery(accountsQuery);

  if (bills.isPending || accounts.isPending) {
    return (
      <Page title="Bills">
        <p className="text-muted-foreground text-sm">Loading…</p>
      </Page>
    );
  }
  if (bills.isError || accounts.isError) {
    return (
      <Page title="Bills">
        <p className="text-destructive text-sm">Couldn't load your bills. Please try again.</p>
      </Page>
    );
  }

  const { today } = bills.data;

  if (accounts.data.length === 0) {
    return (
      <Page title="Bills" intro="What's leaving each account, and when.">
        <Card>
          <CardHeader>
            <CardTitle>Start with an account</CardTitle>
            <CardDescription>
              Add the accounts your bills leave from. Then you'll know where money needs to be
              before each one goes.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <AddAccountForm />
          </CardContent>
        </Card>
      </Page>
    );
  }

  const groups = accounts.data
    .map((account) => {
      const rows = bills.data.bills.filter((b) => b.accountId === account.id);
      // A rough monthly figure (annual bills count a twelfth; one-off payments don't count).
      const perMonth = rows.filter((b) => b.active).reduce((sum, b) => sum + monthlyPence(b), 0);
      return { account, rows, perMonth };
    })
    .filter((g) => g.rows.length > 0);

  return (
    <Page title="Bills" intro="What's leaving each account, and when.">
      <div className="flex gap-2">
        <Link to="/bills/new" className={buttonVariants({ className: "flex-1" })}>
          <Plus aria-hidden /> Add a bill or payment
        </Link>
        <Link to="/bills/accounts" className={buttonVariants({ variant: "outline" })}>
          Accounts
        </Link>
      </div>
      <Link
        to="/bills/payday"
        search={{ which: "current" }}
        className={buttonVariants({ variant: "secondary" })}
      >
        Payday plan: what to move where
      </Link>

      {groups.length === 0 && (
        <EmptyState>
          No bills yet. Add your direct debits one by one; it only takes a minute each.
        </EmptyState>
      )}

      {groups.map(({ account, rows, perMonth }) => (
        <section key={account.id} aria-labelledby={`acc-${account.id}`} className="grid gap-2">
          <div className="flex items-baseline justify-between px-1">
            <h2 id={`acc-${account.id}`} className="font-medium">
              {account.name}
            </h2>
            <span className="text-muted-foreground text-sm">
              about {formatPence(perMonth)} a month
            </span>
          </div>
          <Card className="py-0">
            <ul className="divide-y">
              {rows.map((b) => (
                <li key={b.id}>
                  <Link
                    to="/bills/$billId"
                    params={{ billId: b.id }}
                    className="hover:bg-muted/50 flex items-center gap-3 px-4 py-3"
                  >
                    <div className="grid min-w-0 flex-1 gap-0.5">
                      <span className="truncate font-medium">{b.name}</span>
                      <span className="text-muted-foreground truncate text-xs">
                        {describeSchedule(b)}
                      </span>
                    </div>
                    <div className="grid justify-items-end gap-0.5 text-right">
                      <span className="tabular-nums">{formatPence(b.amountPence, b.currency)}</span>
                      {b.previousAmountPence !== null && (
                        <Badge variant="outline">
                          {changePhrase(b.amountPence, b.previousAmountPence, b.currency)}
                        </Badge>
                      )}
                      {b.next ? (
                        <span className="text-muted-foreground text-xs">
                          {formatDay(b.next.dueOn, today)}
                          {b.next.dueOn !== b.next.nominalOn && " (moved)"}
                        </span>
                      ) : (
                        <Badge variant="secondary">
                          {b.frequency === "once" && b.active ? "Done" : "Paused"}
                        </Badge>
                      )}
                    </div>
                    <ChevronRight className="text-muted-foreground size-4 shrink-0" aria-hidden />
                  </Link>
                </li>
              ))}
            </ul>
          </Card>
        </section>
      ))}
    </Page>
  );
}
