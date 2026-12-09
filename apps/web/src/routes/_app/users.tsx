import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Link, redirect } from "@tanstack/react-router";
import { ChevronLeft, Copy } from "lucide-react";
import { type FormEvent, useState } from "react";
import { toast } from "sonner";
import { Page } from "@/components/page";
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
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { api, unwrap } from "@/lib/api";
import { authClient } from "@/lib/auth-client";
import { formatInstant } from "@/lib/format";
import { adminUsersQuery } from "@/lib/queries";

/** Admins only: add people, send them a set-password link, switch accounts off or delete them. */
export const Route = createFileRoute("/_app/users")({
  beforeLoad: ({ context }) => {
    if (context.session.user.role !== "admin") throw redirect({ to: "/account" });
  },
  component: Users,
});

type Invite = { name: string; link: string; emailed: boolean; validDays: number };

const STATUS = {
  invited: { label: "Invited", variant: "outline" },
  active: { label: "Active", variant: "secondary" },
  "switched-off": { label: "Switched off", variant: "destructive" },
} as const;

function Users() {
  const { session } = Route.useRouteContext();
  const users = useQuery(adminUsersQuery);
  const queryClient = useQueryClient();
  const refresh = () => queryClient.invalidateQueries({ queryKey: adminUsersQuery.queryKey });
  const [invite, setInvite] = useState<Invite | null>(null);

  const newLink = useMutation({
    mutationFn: async (u: { id: string; name: string }) => {
      const res = await api.admin.users[":id"].invite.$post({ param: { id: u.id } });
      return { name: u.name, ...(await unwrap(res)) };
    },
    onSuccess: (data) => setInvite(data),
    onError: (err) => toast.error(err.message),
  });

  /** Better Auth's own admin endpoints: they check the admin role on the server too. */
  const account = useMutation({
    mutationFn: async ({ id, action }: { id: string; action: "ban" | "unban" | "remove" }) => {
      const { error } =
        action === "ban"
          ? await authClient.admin.banUser({ userId: id })
          : action === "unban"
            ? await authClient.admin.unbanUser({ userId: id })
            : await authClient.admin.removeUser({ userId: id });
      if (error) throw new Error(error.message ?? "That didn't work. Please try again.");
      return action;
    },
    onSuccess: async (action) => {
      await refresh();
      toast.success(
        action === "ban"
          ? "Switched off. They've been signed out everywhere."
          : action === "unban"
            ? "Switched back on. They can sign in again."
            : "Account deleted.",
      );
    },
    onError: (err) => toast.error(err.message),
  });

  return (
    <Page title="Users">
      <Link to="/account" className="text-muted-foreground inline-flex items-center gap-1 text-sm">
        <ChevronLeft className="size-4" aria-hidden /> My account
      </Link>

      <AddUserCard
        onAdded={async (data) => {
          setInvite(data);
          await refresh();
        }}
      />

      {invite && <InviteLinkCard invite={invite} onDone={() => setInvite(null)} />}

      <Card>
        <CardHeader>
          <CardTitle>Everyone with an account</CardTitle>
          <CardDescription>
            You can see who has an account, nothing more. Their people, bills and to-dos stay
            private to them.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {users.isPending ? (
            <p className="text-muted-foreground text-sm">Loading…</p>
          ) : users.isError ? (
            <p className="text-destructive text-sm">Couldn't load the list.</p>
          ) : (
            <ul className="grid gap-4">
              {users.data.users.map((u) => {
                const me = u.id === session.user.id;
                const status = STATUS[u.status];
                return (
                  <li key={u.id} className="grid gap-2 border-b pb-4 last:border-b-0 last:pb-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-medium">{u.name}</span>
                      {me && <span className="text-muted-foreground text-sm">(you)</span>}
                      {u.role === "admin" && <Badge>Admin</Badge>}
                      <Badge variant={status.variant}>{status.label}</Badge>
                    </div>
                    <div className="text-muted-foreground text-sm break-all">
                      {u.email} · added {formatInstant(u.createdAt)}
                    </div>
                    {!me && (
                      <div className="flex flex-wrap gap-2">
                        {u.status === "invited" && (
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={newLink.isPending}
                            onClick={() => newLink.mutate(u)}
                          >
                            New set-password link
                          </Button>
                        )}
                        {u.status === "switched-off" ? (
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={account.isPending}
                            onClick={() => account.mutate({ id: u.id, action: "unban" })}
                          >
                            Switch back on
                          </Button>
                        ) : (
                          <Confirm
                            trigger="Switch off"
                            title={`Switch off ${u.name}'s account?`}
                            description="They're signed out everywhere and can't sign in until you switch it back on. Nothing is deleted, and their reminders stop meanwhile."
                            action="Switch off"
                            disabled={account.isPending}
                            onConfirm={() => account.mutate({ id: u.id, action: "ban" })}
                          />
                        )}
                        <Confirm
                          trigger="Delete"
                          title={`Delete ${u.name}'s account?`}
                          description="This deletes their account and everything in it: people, bills, to-dos and history. It can't be undone."
                          action="Delete for good"
                          destructive
                          disabled={account.isPending}
                          onConfirm={() => account.mutate({ id: u.id, action: "remove" })}
                        />
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </CardContent>
      </Card>
    </Page>
  );
}

function AddUserCard({ onAdded }: { onAdded: (invite: Invite) => Promise<void> }) {
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [error, setError] = useState<string | null>(null);

  const add = useMutation({
    mutationFn: async () => unwrap(await api.admin.users.$post({ json: { name, email } })),
    onSuccess: async (data) => {
      setName("");
      setEmail("");
      await onAdded({ name: data.user.name, ...data });
    },
    onError: (err) => setError(err.message),
  });

  function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    add.mutate();
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Add someone</CardTitle>
        <CardDescription>
          They get a link to choose their own password. You never see or set it.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <form onSubmit={submit} className="grid gap-4">
          <div className="grid gap-2">
            <Label htmlFor="new-user-name">Their name</Label>
            <Input
              id="new-user-name"
              required
              autoComplete="off"
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </div>
          <div className="grid gap-2">
            <Label htmlFor="new-user-email">Their email</Label>
            <Input
              id="new-user-email"
              type="email"
              required
              autoComplete="off"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
          </div>
          {error && (
            <p role="alert" className="text-destructive text-sm">
              {error}
            </p>
          )}
          <Button type="submit" disabled={add.isPending} className="justify-self-start">
            Add them
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}

function InviteLinkCard({ invite, onDone }: { invite: Invite; onDone: () => void }) {
  async function copy() {
    try {
      await navigator.clipboard.writeText(invite.link);
      toast.success("Link copied.");
    } catch {
      toast.error("Couldn't copy. Press and hold the link to copy it instead.");
    }
  }

  return (
    <Card role="status">
      <CardHeader>
        <CardTitle>Link for {invite.name}</CardTitle>
        <CardDescription>
          {invite.emailed
            ? "We've emailed it to them. If it doesn't arrive, send it another way, such as WhatsApp."
            : "Email isn't set up to reach them, so send it yourself, such as on WhatsApp."}{" "}
          It works once, within {invite.validDays} days.
        </CardDescription>
      </CardHeader>
      <CardContent className="grid gap-3">
        <p className="bg-muted rounded-lg p-3 font-mono text-xs break-all">{invite.link}</p>
        <div className="flex flex-wrap gap-2">
          <Button onClick={copy}>
            <Copy className="size-4" aria-hidden /> Copy link
          </Button>
          <Button variant="ghost" onClick={onDone}>
            Done
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}

function Confirm(props: {
  trigger: string;
  title: string;
  description: string;
  action: string;
  destructive?: boolean;
  disabled?: boolean;
  onConfirm: () => void;
}) {
  return (
    <AlertDialog>
      <AlertDialogTrigger asChild>
        <Button size="sm" variant="ghost" disabled={props.disabled}>
          {props.trigger}
        </Button>
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{props.title}</AlertDialogTitle>
          <AlertDialogDescription>{props.description}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Keep it</AlertDialogCancel>
          <AlertDialogAction
            variant={props.destructive ? "destructive" : "default"}
            onClick={props.onConfirm}
          >
            {props.action}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
