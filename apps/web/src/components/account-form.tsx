import { useMutation, useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { api, unwrap } from "@/lib/api";
import { accountsQuery } from "@/lib/queries";

/** Adds a bank account by name. Names only: never an account number (rule 9). */
export function AddAccountForm({ onAdded }: { onAdded?: (id: string) => void }) {
  const queryClient = useQueryClient();
  const [name, setName] = useState("");
  const [bank, setBank] = useState("");

  const add = useMutation({
    mutationFn: async () =>
      unwrap(await api.accounts.$post({ json: { name, bank: bank.trim() || null } })),
    onSuccess: async (row) => {
      setName("");
      setBank("");
      await queryClient.invalidateQueries({ queryKey: accountsQuery.queryKey });
      onAdded?.(row.id);
    },
  });

  function submit(e: FormEvent) {
    e.preventDefault();
    if (name.trim()) add.mutate();
  }

  return (
    <form onSubmit={submit} className="grid gap-3">
      <div className="grid gap-2">
        <Label htmlFor="account-name">Account name</Label>
        <Input
          id="account-name"
          placeholder="e.g. Joint account"
          value={name}
          onChange={(e) => setName(e.target.value)}
          autoComplete="off"
          required
        />
      </div>
      <div className="grid gap-2">
        <Label htmlFor="account-bank">Bank (optional)</Label>
        <Input
          id="account-bank"
          placeholder="e.g. Monzo"
          value={bank}
          onChange={(e) => setBank(e.target.value)}
          autoComplete="off"
        />
      </div>
      <p className="text-muted-foreground text-sm">
        Just a name you'll recognise. Never your account number or card details.
      </p>
      {add.error && (
        <p role="alert" className="text-destructive text-sm">
          {add.error.message}
        </p>
      )}
      <Button type="submit" variant="outline" disabled={add.isPending || !name.trim()}>
        Add account
      </Button>
    </form>
  );
}
