import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { api, unwrap } from "@/lib/api";
import { emailQuery, meQuery } from "@/lib/queries";

/** The Sunday email: on or off, and a way to see it now. */
export function EmailCard() {
  const email = useQuery(emailQuery);
  const me = useQuery(meQuery);
  const queryClient = useQueryClient();

  const toggle = useMutation({
    mutationFn: async (weeklyEmail: boolean) =>
      unwrap(await api.settings.$patch({ json: { weeklyEmail } })),
    onSuccess: async (_row, on) => {
      await queryClient.invalidateQueries({ queryKey: meQuery.queryKey });
      toast(on ? "The weekly email is on." : "No more weekly emails.");
    },
    onError: (err) => toast.error(err.message),
  });

  const sendNow = useMutation({
    mutationFn: async () => unwrap(await api.email.digest.$post()),
    onSuccess: () =>
      toast.success(`Sent to ${me.data?.user.email ?? "your email"}. It may take a minute.`),
    onError: (err) => toast.error(err.message),
  });

  const settings = me.data?.settings;
  if (!settings || !email.data) return null;
  const on = settings.weeklyEmail;

  return (
    <Card>
      <CardHeader>
        <CardTitle>Weekly email</CardTitle>
        <CardDescription>
          Every Sunday evening: the week's bills, and the payday plan when payday is near. A backup
          in case notifications go quiet.
        </CardDescription>
      </CardHeader>
      <CardContent className="grid gap-2">
        {!email.data.enabled ? (
          <p className="text-muted-foreground text-sm">
            Email isn't set up on the server yet (it needs a Resend API key; see the README).
          </p>
        ) : (
          <>
            <Button variant="outline" onClick={() => sendNow.mutate()} disabled={sendNow.isPending}>
              Send this week's email to me now
            </Button>
            <Button variant="ghost" onClick={() => toggle.mutate(!on)} disabled={toggle.isPending}>
              {on ? "Turn the weekly email off" : "Turn the weekly email on"}
            </Button>
            {!on && <p className="text-muted-foreground text-sm">The weekly email is off.</p>}
          </>
        )}
      </CardContent>
    </Card>
  );
}
