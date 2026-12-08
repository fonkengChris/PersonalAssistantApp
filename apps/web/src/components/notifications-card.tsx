import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { api, unwrap } from "@/lib/api";
import { formatInstant } from "@/lib/format";
import { isInstalled, promptInstall, useCanInstall } from "@/lib/install";
import { currentSubscription, disablePush, enablePush, pushSupport } from "@/lib/push";
import { pushQuery, schedulerQuery } from "@/lib/queries";

const thisDeviceQuery = {
  queryKey: ["push", "this-device"],
  queryFn: async () => (await currentSubscription())?.endpoint ?? null,
};

/** Turn push on or off for this device, send a test, and see the other devices. */
export function NotificationsCard() {
  const server = useQuery(pushQuery);
  const thisDevice = useQuery(thisDeviceQuery);
  const queryClient = useQueryClient();
  const support = pushSupport();
  const permission = "Notification" in window ? Notification.permission : "default";

  const refresh = () => queryClient.invalidateQueries({ queryKey: ["push"] });

  const turnOn = useMutation({
    mutationFn: async () => enablePush(server.data?.publicKey ?? ""),
    onSuccess: async (result) => {
      await refresh();
      if (result === "denied") {
        toast("No problem. You can turn notifications on here whenever you like.");
      } else {
        toast.success("Notifications are on for this device.");
      }
    },
    onError: (err) => toast.error(err.message),
  });

  const turnOff = useMutation({
    mutationFn: disablePush,
    onSuccess: async () => {
      await refresh();
      toast("Notifications are off for this device.");
    },
    onError: (err) => toast.error(err.message),
  });

  const test = useMutation({
    mutationFn: async () => unwrap(await api.push.test.$post()),
    onSuccess: async ({ sent, removed, failed }) => {
      await refresh();
      if (sent > 0) {
        toast.success(
          sent === 1 ? "Sent. It should appear in a moment." : `Sent to your ${sent} devices.`,
        );
      } else {
        toast.error("It didn't go through. Try turning notifications off and on again.");
      }
      if (removed > 0) toast(`Removed ${removed} device(s) that no longer accept notifications.`);
      if (failed > 0 && sent > 0)
        toast(`${failed} device(s) didn't answer. They'll be tried again.`);
    },
    onError: (err) => toast.error(err.message),
  });

  const devices = server.data?.devices ?? [];
  const onHere = thisDevice.data != null && devices.some((d) => d.endpoint === thisDevice.data);
  const others = devices.filter((d) => d.endpoint !== thisDevice.data);

  let body: React.ReactNode;
  if (server.isPending || thisDevice.isPending) {
    body = <p className="text-muted-foreground text-sm">Loading…</p>;
  } else if (server.isError) {
    body = <p className="text-destructive text-sm">Couldn't check notifications. Try again.</p>;
  } else if (!server.data.enabled) {
    body = (
      <p className="text-muted-foreground text-sm">
        Notifications aren't set up on the server yet (it needs VAPID keys; see the README).
      </p>
    );
  } else if (support === "needs-install") {
    body = (
      <p className="text-muted-foreground text-sm">
        On iPhone, add this app to your Home Screen first (Share, then "Add to Home Screen"), and
        open it from there.
      </p>
    );
  } else if (support === "unsupported") {
    body = <p className="text-muted-foreground text-sm">This browser can't show notifications.</p>;
  } else if (permission === "denied" && !onHere) {
    body = (
      <p className="text-muted-foreground text-sm">
        Notifications are blocked for this app. You can allow them in your browser's site settings,
        then come back here.
      </p>
    );
  } else if (onHere) {
    body = (
      <div className="grid gap-2">
        <Button onClick={() => test.mutate()} disabled={test.isPending}>
          Send a test notification
        </Button>
        <Button variant="ghost" onClick={() => turnOff.mutate()} disabled={turnOff.isPending}>
          Turn off for this device
        </Button>
      </div>
    );
  } else {
    body = (
      <Button onClick={() => turnOn.mutate()} disabled={turnOn.isPending}>
        Turn on for this device
      </Button>
    );
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Notifications</CardTitle>
        <CardDescription>
          {onHere
            ? "On for this device."
            : "A gentle heads-up before bills leave, so you're never caught short."}
        </CardDescription>
      </CardHeader>
      <CardContent className="grid gap-4">
        {body}
        <SchedulerStatus />
        {others.length > 0 && (
          <div className="grid gap-1 text-sm">
            <p className="text-muted-foreground">Also on</p>
            <ul className="grid gap-1">
              {others.map((d) => (
                <li key={d.id} className="flex justify-between gap-2">
                  <span>{d.deviceLabel ?? "Another device"}</span>
                  <span className="text-muted-foreground text-xs">
                    {d.lastSuccessAt
                      ? `last reached ${formatInstant(d.lastSuccessAt)}`
                      : `added ${formatInstant(d.createdAt)}`}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

/** Offers Chrome's install prompt when it's available and the app isn't installed yet. */
export function InstallCard() {
  const canInstall = useCanInstall();
  if (isInstalled() || !canInstall) return null;
  return (
    <Card>
      <CardHeader>
        <CardTitle>Install the app</CardTitle>
        <CardDescription>
          Opens from your home screen like any other app, and works without a connection.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <Button variant="outline" className="w-full" onClick={() => void promptInstall()}>
          Install
        </Button>
      </CardContent>
    </Card>
  );
}

const minutesAgo = (at: string) =>
  Math.max(0, Math.round((Date.now() - new Date(at).getTime()) / 60_000));

/** When reminders were last checked: surfaces a scheduler that has stopped (rule 5). */
function SchedulerStatus() {
  const status = useQuery(schedulerQuery);
  if (!status.data) return null;
  const { lastTickAt, healthy } = status.data;
  if (!lastTickAt) {
    return (
      <p className="text-muted-foreground text-xs">
        Reminders start being checked within a few minutes of the server starting.
      </p>
    );
  }
  const ago = minutesAgo(lastTickAt);
  if (healthy) {
    return (
      <p className="text-muted-foreground text-xs">
        Reminders checked {ago <= 1 ? "just now" : `${ago} minutes ago`}.
      </p>
    );
  }
  return (
    <p role="status" className="text-destructive text-xs">
      Reminders haven't been checked since {formatInstant(lastTickAt)},{" "}
      {new Date(lastTickAt).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}.
      The server may be off; anything due will go out once it's back.
    </p>
  );
}
