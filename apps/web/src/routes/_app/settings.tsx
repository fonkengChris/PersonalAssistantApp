import { useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { toast } from "sonner";
import { BillSettingsCard } from "@/components/bill-settings-card";
import { EmailCard } from "@/components/email-card";
import { InstallCard, NotificationsCard } from "@/components/notifications-card";
import { Page } from "@/components/page";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { authClient } from "@/lib/auth-client";
import { disablePush } from "@/lib/push";
import { circlesQuery } from "@/lib/queries";

export const Route = createFileRoute("/_app/settings")({ component: Settings });

function Settings() {
  const { session } = Route.useRouteContext();
  const circles = useQuery(circlesQuery);
  const queryClient = useQueryClient();
  const navigate = useNavigate();

  async function addPasskey() {
    const result = await authClient.passkey.addPasskey({
      name: navigator.platform || "This device",
    });
    if (result?.error) toast.error("The passkey wasn't saved. You can try again any time.");
    else toast.success("Passkey saved. Next time you can sign in without your password.");
  }

  async function signOut() {
    // Stop this device getting the next person's reminders (shared computers).
    await disablePush().catch(() => {});
    await authClient.signOut();
    queryClient.clear();
    await navigate({ to: "/sign-in", search: {} });
  }

  return (
    <Page title="Settings">
      <NotificationsCard />
      <InstallCard />
      <BillSettingsCard />
      <EmailCard />

      <Card>
        <CardHeader>
          <CardTitle>Circles</CardTitle>
          <CardDescription>How often you'd like to be in touch with each circle.</CardDescription>
        </CardHeader>
        <CardContent>
          {circles.isPending ? (
            <p className="text-muted-foreground text-sm">Loading…</p>
          ) : circles.isError ? (
            <p className="text-destructive text-sm">
              Couldn't load your circles. Pull to try again.
            </p>
          ) : (
            <ul className="grid gap-2 text-sm">
              {circles.data.map((c) => (
                <li key={c.id} className="flex justify-between">
                  <span>{c.name}</span>
                  <span className="text-muted-foreground">
                    every {c.defaultRhythmDays} days by {c.defaultMode}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Account</CardTitle>
          <CardDescription>{session.user.email}</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-2">
          <Button variant="outline" onClick={addPasskey}>
            Add a passkey on this device
          </Button>
          <Button variant="ghost" onClick={signOut}>
            Sign out
          </Button>
        </CardContent>
      </Card>
    </Page>
  );
}
