import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { ChevronLeft, ChevronRight, KeyRound, Trash2, Users } from "lucide-react";
import { type FormEvent, useState } from "react";
import { toast } from "sonner";
import { Page } from "@/components/page";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { authClient } from "@/lib/auth-client";
import { formatInstant } from "@/lib/format";
import { disablePush } from "@/lib/push";

export const Route = createFileRoute("/_app/account")({ component: Account });

const MIN_PASSWORD = 12;

/** My account: who you're signed in as, your password and passkeys, and signing out. */
function Account() {
  const { session } = Route.useRouteContext();
  const queryClient = useQueryClient();
  const navigate = useNavigate();

  async function signOut() {
    // Stop this device getting the next person's reminders (shared computers).
    await disablePush().catch(() => {});
    await authClient.signOut();
    queryClient.clear();
    await navigate({ to: "/sign-in", search: {} });
  }

  return (
    <Page title="My account">
      <Link to="/settings" className="text-muted-foreground inline-flex items-center gap-1 text-sm">
        <ChevronLeft className="size-4" aria-hidden /> Settings
      </Link>

      <Card>
        <CardHeader>
          <CardTitle>{session.user.name}</CardTitle>
          <CardDescription>{session.user.email}</CardDescription>
        </CardHeader>
      </Card>

      {session.user.role === "admin" && (
        <Link
          to="/users"
          className="bg-card hover:bg-muted/50 flex items-center gap-3 rounded-xl border px-4 py-3"
        >
          <Users className="text-muted-foreground size-6 shrink-0" aria-hidden />
          <span className="grid min-w-0 flex-1">
            <span className="font-medium">Users</span>
            <span className="text-muted-foreground text-sm">Add people, switch accounts off</span>
          </span>
          <ChevronRight className="text-muted-foreground size-4" aria-hidden />
        </Link>
      )}

      <ChangePasswordCard />
      <PasskeysCard />

      <Card>
        <CardHeader>
          <CardTitle>Sign out</CardTitle>
          <CardDescription>
            Notifications stop on this device until you sign in again.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <Button variant="outline" onClick={signOut}>
            Sign out
          </Button>
        </CardContent>
      </Card>
    </Page>
  );
}

function ChangePasswordCard() {
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [confirm, setConfirm] = useState("");
  const [signOutOthers, setSignOutOthers] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    if (next.length < MIN_PASSWORD) {
      return setError(`The new password needs at least ${MIN_PASSWORD} characters.`);
    }
    if (next !== confirm) return setError("The two new passwords don't match.");
    if (next === current) return setError("That's the same as your current password.");
    setBusy(true);
    const { error } = await authClient.changePassword({
      currentPassword: current,
      newPassword: next,
      revokeOtherSessions: signOutOthers,
    });
    setBusy(false);
    if (error) {
      return setError(
        error.status === 400 && /invalid password/i.test(error.message ?? "")
          ? "Your current password isn't right."
          : (error.message ?? "That didn't work. Please try again."),
      );
    }
    setCurrent("");
    setNext("");
    setConfirm("");
    toast.success(
      signOutOthers ? "Password changed. Your other devices are signed out." : "Password changed.",
    );
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Change password</CardTitle>
        <CardDescription>You'll need your current one.</CardDescription>
      </CardHeader>
      <CardContent>
        <form onSubmit={submit} className="grid gap-4">
          <div className="grid gap-2">
            <Label htmlFor="current-password">Current password</Label>
            <Input
              id="current-password"
              type="password"
              autoComplete="current-password"
              required
              value={current}
              onChange={(e) => setCurrent(e.target.value)}
            />
          </div>
          <div className="grid gap-2">
            <Label htmlFor="new-password">New password</Label>
            <Input
              id="new-password"
              type="password"
              autoComplete="new-password"
              required
              minLength={MIN_PASSWORD}
              value={next}
              onChange={(e) => setNext(e.target.value)}
            />
            <p className="text-muted-foreground text-sm">At least {MIN_PASSWORD} characters.</p>
          </div>
          <div className="grid gap-2">
            <Label htmlFor="confirm-password">New password again</Label>
            <Input
              id="confirm-password"
              type="password"
              autoComplete="new-password"
              required
              value={confirm}
              onChange={(e) => setConfirm(e.target.value)}
            />
          </div>
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              className="size-4"
              checked={signOutOthers}
              onChange={(e) => setSignOutOthers(e.target.checked)}
            />
            Sign out my other devices
          </label>
          {error && (
            <p role="alert" className="text-destructive text-sm">
              {error}
            </p>
          )}
          <Button type="submit" disabled={busy} className="justify-self-start">
            Change password
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}

const passkeysQuery = {
  queryKey: ["passkeys"],
  queryFn: async () => {
    const { data, error } = await authClient.passkey.listUserPasskeys();
    if (error) throw new Error(error.message ?? "Couldn't load your passkeys.");
    return data ?? [];
  },
};

function PasskeysCard() {
  const passkeys = useQuery(passkeysQuery);
  const queryClient = useQueryClient();
  const refresh = () => queryClient.invalidateQueries({ queryKey: passkeysQuery.queryKey });

  const add = useMutation({
    mutationFn: async () => {
      const result = await authClient.passkey.addPasskey({
        name: navigator.platform || "This device",
      });
      if (result?.error) throw new Error("The passkey wasn't saved. You can try again any time.");
    },
    onSuccess: async () => {
      await refresh();
      toast.success("Passkey saved. Next time you can sign in without your password.");
    },
    onError: (err) => toast.error(err.message),
  });

  const remove = useMutation({
    mutationFn: async (id: string) => {
      const { error } = await authClient.passkey.deletePasskey({ id });
      if (error) throw new Error(error.message ?? "Couldn't remove that passkey.");
    },
    onSuccess: async () => {
      await refresh();
      toast.success("Passkey removed.");
    },
    onError: (err) => toast.error(err.message),
  });

  return (
    <Card>
      <CardHeader>
        <CardTitle>Passkeys</CardTitle>
        <CardDescription>
          Sign in with your fingerprint, face or screen lock instead of typing a password.
        </CardDescription>
      </CardHeader>
      <CardContent className="grid gap-3">
        {passkeys.isPending ? (
          <p className="text-muted-foreground text-sm">Loading…</p>
        ) : passkeys.isError ? (
          <p className="text-destructive text-sm">Couldn't load your passkeys.</p>
        ) : passkeys.data.length === 0 ? (
          <p className="text-muted-foreground text-sm">None yet.</p>
        ) : (
          <ul className="grid gap-2">
            {passkeys.data.map((p) => (
              <li key={p.id} className="flex items-center gap-3 text-sm">
                <KeyRound className="text-muted-foreground size-4 shrink-0" aria-hidden />
                <div className="grid min-w-0 flex-1">
                  <span className="truncate">{p.name || "Passkey"}</span>
                  <span className="text-muted-foreground text-xs">
                    Added {formatInstant(p.createdAt)}
                  </span>
                </div>
                <Button
                  variant="ghost"
                  size="icon"
                  className="size-8"
                  aria-label={`Remove passkey ${p.name || ""}`.trim()}
                  disabled={remove.isPending}
                  onClick={() => remove.mutate(p.id)}
                >
                  <Trash2 className="size-4" aria-hidden />
                </Button>
              </li>
            ))}
          </ul>
        )}
        <Button
          variant="outline"
          className="justify-self-start"
          disabled={add.isPending}
          onClick={() => add.mutate()}
        >
          Add a passkey on this device
        </Button>
      </CardContent>
    </Card>
  );
}
