import { createFileRoute, Link } from "@tanstack/react-router";
import { ChevronRight, CircleUser } from "lucide-react";
import { AppearanceCard } from "@/components/appearance-card";
import { AutoLoggingCard } from "@/components/auto-logging-card";
import { BillSettingsCard } from "@/components/bill-settings-card";
import { CapacityCard } from "@/components/capacity-card";
import { CirclesCard } from "@/components/circles-card";
import { EmailCard } from "@/components/email-card";
import { InstallCard, NotificationsCard } from "@/components/notifications-card";
import { Page } from "@/components/page";
import { SlotsCard } from "@/components/slots-card";
import { TodoSettingsCard } from "@/components/todo-settings-card";

export const Route = createFileRoute("/_app/settings")({ component: Settings });

function Settings() {
  const { session } = Route.useRouteContext();

  return (
    <Page title="Settings">
      <Link
        to="/account"
        className="bg-card hover:bg-muted/50 flex items-center gap-3 rounded-xl border px-4 py-3"
      >
        <CircleUser className="text-muted-foreground size-8 shrink-0" aria-hidden />
        <span className="grid min-w-0 flex-1">
          <span className="font-medium">My account</span>
          <span className="text-muted-foreground truncate text-sm">
            {session.user.email} · password, passkeys, sign out
          </span>
        </span>
        <ChevronRight className="text-muted-foreground size-4" aria-hidden />
      </Link>

      <SlotsCard />
      <CapacityCard />
      <NotificationsCard />
      <InstallCard />
      <BillSettingsCard />
      <TodoSettingsCard />
      <EmailCard />
      <AutoLoggingCard />
      <AppearanceCard />

      <CirclesCard />
    </Page>
  );
}
