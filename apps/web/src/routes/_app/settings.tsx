import { useQueryClient } from "@tanstack/react-query";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { toast } from "sonner";
import { AppearanceCard } from "@/components/appearance-card";
import { AutoLoggingCard } from "@/components/auto-logging-card";
import { BillSettingsCard } from "@/components/bill-settings-card";
import { CapacityCard } from "@/components/capacity-card";
import { CirclesCard } from "@/components/circles-card";
import { EmailCard } from "@/components/email-card";
import { InstallCard, NotificationsCard } from "@/components/notifications-card";
import { Page } from "@/components/page";
import { SlotsCard } from "@/components/slots-card";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { authClient } from "@/lib/auth-client";
import { disablePush } from "@/lib/push";

export const Route = createFileRoute("/_app/settings")({ component: Settings });

function Settings() {
  const { session } = Route.useRouteContext();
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
      <SlotsCard />
      <CapacityCard />
      <NotificationsCard />
      <InstallCard />
      <BillSettingsCard />
      <EmailCard />
      <AutoLoggingCard />
      <AppearanceCard />

      <CirclesCard />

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
