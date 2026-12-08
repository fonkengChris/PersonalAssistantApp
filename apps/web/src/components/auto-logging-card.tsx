import { WEBHOOK } from "@pa/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Copy } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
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
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { api, unwrap } from "@/lib/api";
import { meQuery } from "@/lib/queries";

/** Where the phone posts. In development the phone reaches the server through `adb reverse`. */
const hookUrl = () =>
  import.meta.env.DEV
    ? "http://localhost:3000/api/hooks/call-ended"
    : `${window.location.origin}/api/hooks/call-ended`;

async function copy(text: string, what: string) {
  try {
    await navigator.clipboard.writeText(text);
    toast.success(`${what} copied.`);
  } catch {
    toast.error("Couldn't copy. Select it and copy it by hand.");
  }
}

function CopyField({ label, value }: { label: string; value: string }) {
  return (
    <div className="grid gap-1">
      <span className="text-muted-foreground text-xs">{label}</span>
      <div className="flex items-center gap-2">
        <code className="bg-muted min-w-0 flex-1 rounded-md px-2 py-1.5 text-xs break-all">
          {value}
        </code>
        <Button
          size="sm"
          variant="ghost"
          aria-label={`Copy ${label.toLowerCase()}`}
          onClick={() => copy(value, label)}
        >
          <Copy aria-hidden />
        </Button>
      </div>
    </div>
  );
}

/**
 * Automatic call logging (Stage 16): a token for Tasker or MacroDroid, shown once when it's
 * made (only its hash is kept), with a short setup guide.
 */
export function AutoLoggingCard() {
  const me = useQuery(meQuery);
  const queryClient = useQueryClient();
  const [token, setToken] = useState<string | null>(null);
  const enabled = me.data?.settings?.webhookEnabled ?? false;

  const create = useMutation({
    mutationFn: async () => unwrap(await api.settings["webhook-token"].$post()),
    onSuccess: async ({ token }) => {
      setToken(token);
      await queryClient.invalidateQueries({ queryKey: meQuery.queryKey });
    },
    onError: (err) => toast.error(err.message),
  });
  const turnOff = useMutation({
    mutationFn: async () => unwrap(await api.settings["webhook-token"].$delete()),
    onSuccess: async () => {
      setToken(null);
      await queryClient.invalidateQueries({ queryKey: meQuery.queryKey });
      toast("Automatic logging is off. Logging by hand works as always.");
    },
    onError: (err) => toast.error(err.message),
  });

  if (!me.data) return null;
  const url = hookUrl();
  const example = JSON.stringify(
    { number: "<their number>", direction: "out", durationSec: "<seconds>" },
    null,
    2,
  );

  return (
    <Card>
      <CardHeader>
        <CardTitle>Automatic call logging</CardTitle>
        <CardDescription>
          Optional, for Android. Tasker or MacroDroid tells the app when a call ends, so calls are
          logged without a tap. Only numbers of people in the app are logged.
        </CardDescription>
      </CardHeader>
      <CardContent className="grid gap-3">
        {token ? (
          <div className="grid gap-3">
            <p className="text-sm">
              Here's your token. Copy it into your automation app now. For your security it won't be
              shown again (you can always make a new one).
            </p>
            <CopyField label="Token" value={token} />
            <CopyField label="URL" value={url} />
            <Button variant="outline" onClick={() => setToken(null)}>
              Done
            </Button>
          </div>
        ) : enabled ? (
          <>
            <p className="text-sm">Automatic logging is on.</p>
            <CopyField label="URL" value={url} />
            <div className="flex flex-wrap gap-2">
              <AlertDialog>
                <AlertDialogTrigger asChild>
                  <Button variant="outline">Make a new token</Button>
                </AlertDialogTrigger>
                <AlertDialogContent>
                  <AlertDialogHeader>
                    <AlertDialogTitle>Make a new token?</AlertDialogTitle>
                    <AlertDialogDescription>
                      The current one stops working straight away, so you'll need to paste the new
                      one into your automation app.
                    </AlertDialogDescription>
                  </AlertDialogHeader>
                  <AlertDialogFooter>
                    <AlertDialogCancel>Keep the current one</AlertDialogCancel>
                    <AlertDialogAction onClick={() => create.mutate()}>
                      Make a new one
                    </AlertDialogAction>
                  </AlertDialogFooter>
                </AlertDialogContent>
              </AlertDialog>
              <Button variant="ghost" onClick={() => turnOff.mutate()} disabled={turnOff.isPending}>
                Turn off
              </Button>
            </div>
          </>
        ) : (
          <Button
            variant="outline"
            className="justify-self-start"
            onClick={() => create.mutate()}
            disabled={create.isPending}
          >
            Set up automatic logging
          </Button>
        )}

        <details className="text-sm">
          <summary className="cursor-pointer font-medium">How to set it up</summary>
          <ol className="mt-2 grid list-decimal gap-2 pl-5">
            <li>
              In Tasker (or MacroDroid), make a profile (macro) that runs when a phone call ends.
              Make one for calls you make and one for calls you get; add one for missed calls if you
              like.
            </li>
            <li>
              Give it an <strong>HTTP Request</strong> action: method <code>POST</code>, the URL
              above, and a header <code>Authorization: Bearer &lt;your token&gt;</code> with{" "}
              <code>Content-Type: application/json</code>.
            </li>
            <li>
              As the body, send the call's number, direction (<code>out</code> or <code>in</code>)
              and how long it lasted in seconds:
              <pre className="bg-muted mt-1 overflow-x-auto rounded-md p-2 text-xs">{example}</pre>
              Fill the placeholders with your app's call variables (in Tasker they're under built-in
              variables, for example <code>%CONUM</code> and <code>%CODUR</code> for calls you make;
              check the names in your version). If there's no duration, send{" "}
              <code>"answered": true</code> instead; for a missed call send{" "}
              <code>"missed": true</code>.
            </li>
            <li>
              Calls under {WEBHOOK.minTalkSec} seconds count as not getting through. If you also log
              a call by hand, it isn't counted twice.
            </li>
          </ol>
          {import.meta.env.DEV && (
            <p className="text-muted-foreground mt-2 text-xs">
              Development: with the phone on USB, run <code>adb reverse tcp:3000 tcp:3000</code> so
              the phone's localhost:3000 reaches this server.
            </p>
          )}
        </details>
      </CardContent>
    </Card>
  );
}
