import type { BillCreate } from "@pa/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { ChevronLeft } from "lucide-react";
import { toast } from "sonner";
import { AddAccountForm } from "@/components/account-form";
import { BillForm } from "@/components/bill-form";
import { Page } from "@/components/page";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { api, unwrap } from "@/lib/api";
import { accountsQuery, billsQuery } from "@/lib/queries";

export const Route = createFileRoute("/_app/bills/new")({ component: NewBill });

function NewBill() {
  const accounts = useQuery(accountsQuery);
  const queryClient = useQueryClient();
  const navigate = useNavigate();

  const create = useMutation({
    mutationFn: async (bill: BillCreate) => unwrap(await api.bills.$post({ json: bill })),
    onSuccess: async (bill) => {
      await queryClient.invalidateQueries({ queryKey: billsQuery.queryKey });
      toast.success(`${bill.name} added.`);
      await navigate({ to: "/bills/$billId", params: { billId: bill.id } });
    },
  });

  return (
    <Page title="Add a bill">
      <Link to="/bills" className="text-muted-foreground inline-flex items-center gap-1 text-sm">
        <ChevronLeft className="size-4" aria-hidden /> Bills
      </Link>
      {accounts.isPending ? (
        <p className="text-muted-foreground text-sm">Loading…</p>
      ) : accounts.isError ? (
        <p className="text-destructive text-sm">Couldn't load your accounts. Please try again.</p>
      ) : accounts.data.length === 0 ? (
        <Card>
          <CardHeader>
            <CardTitle>First, which account does it leave from?</CardTitle>
            <CardDescription>Add an account, then fill in the bill.</CardDescription>
          </CardHeader>
          <CardContent>
            <AddAccountForm />
          </CardContent>
        </Card>
      ) : (
        <>
          <BillForm
            accounts={accounts.data}
            submitLabel="Save bill"
            busy={create.isPending}
            onSubmit={(bill) => create.mutate(bill)}
          />
          {create.error && (
            <p role="alert" className="text-destructive text-sm">
              {create.error.message}
            </p>
          )}
        </>
      )}
    </Page>
  );
}
