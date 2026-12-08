import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import { ChevronLeft } from "lucide-react";
import { type FormEvent, useState } from "react";
import { toast } from "sonner";
import { AddAccountForm } from "@/components/account-form";
import { Page } from "@/components/page";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { api, unwrap } from "@/lib/api";
import { accountsQuery, billsQuery } from "@/lib/queries";

export const Route = createFileRoute("/_app/bills/accounts")({ component: Accounts });

type Account = { id: string; name: string; bank: string | null };

function Accounts() {
  const accounts = useQuery(accountsQuery);

  return (
    <Page title="Accounts" intro="Where your bills leave from.">
      <Link to="/bills" className="text-muted-foreground inline-flex items-center gap-1 text-sm">
        <ChevronLeft className="size-4" aria-hidden /> Bills
      </Link>

      {accounts.isPending ? (
        <p className="text-muted-foreground text-sm">Loading…</p>
      ) : accounts.isError ? (
        <p className="text-destructive text-sm">Couldn't load your accounts. Please try again.</p>
      ) : (
        accounts.data.length > 0 && (
          <Card className="py-0">
            <ul className="divide-y">
              {accounts.data.map((a) => (
                <AccountRow key={a.id} account={a} />
              ))}
            </ul>
          </Card>
        )
      )}

      <Card>
        <CardHeader>
          <CardTitle>Add an account</CardTitle>
        </CardHeader>
        <CardContent>
          <AddAccountForm onAdded={() => toast.success("Account added.")} />
        </CardContent>
      </Card>
    </Page>
  );
}

function AccountRow({ account }: { account: Account }) {
  const queryClient = useQueryClient();
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(account.name);

  const refresh = () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: accountsQuery.queryKey }),
      queryClient.invalidateQueries({ queryKey: billsQuery.queryKey }),
    ]);

  const rename = useMutation({
    mutationFn: async () =>
      unwrap(
        await api.accounts[":id"].$patch({
          param: { id: account.id },
          json: { name: name.trim() },
        }),
      ),
    onSuccess: async () => {
      setEditing(false);
      await refresh();
    },
    onError: (err) => toast.error(err.message),
  });

  const remove = useMutation({
    mutationFn: async () =>
      unwrap(await api.accounts[":id"].$delete({ param: { id: account.id } })),
    onSuccess: async () => {
      toast.success(`${account.name} removed.`);
      await refresh();
    },
    onError: (err) => toast.error(err.message),
  });

  function submit(e: FormEvent) {
    e.preventDefault();
    if (name.trim() && name.trim() !== account.name) rename.mutate();
    else setEditing(false);
  }

  if (editing) {
    return (
      <li className="px-4 py-3">
        <form onSubmit={submit} className="flex gap-2">
          <Input
            aria-label="Account name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            autoFocus
          />
          <Button type="submit" disabled={rename.isPending}>
            Save
          </Button>
        </form>
      </li>
    );
  }

  return (
    <li className="flex items-center gap-2 px-4 py-3">
      <div className="grid min-w-0 flex-1">
        <span className="truncate font-medium">{account.name}</span>
        {account.bank && <span className="text-muted-foreground text-xs">{account.bank}</span>}
      </div>
      <Button variant="ghost" size="sm" onClick={() => setEditing(true)}>
        Rename
      </Button>
      <Button variant="ghost" size="sm" disabled={remove.isPending} onClick={() => remove.mutate()}>
        Remove
      </Button>
    </li>
  );
}
