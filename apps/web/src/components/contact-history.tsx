import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { MessageCircle, Phone, PhoneMissed, Trash2, Users } from "lucide-react";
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
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { api, unwrap } from "@/lib/api";
import { formatWhen } from "@/lib/format";
import { contactsQuery } from "@/lib/queries";

type Entry = {
  type: "call" | "text" | "visit";
  channel: "phone" | "sms" | "whatsapp" | "in_person";
  direction: "out" | "in";
  outcome: "reached" | "message" | "no_answer";
  durationSec: number | null;
};

const VIA: Record<Entry["channel"], string> = {
  phone: "",
  sms: " by SMS",
  whatsapp: " on WhatsApp",
  in_person: "",
};

/** "You called on WhatsApp · 12 min", "Dad called · missed", "You met up". */
export function describeContact(c: Entry, name: string): string {
  const who = c.direction === "out" ? "You" : name;
  if (c.type === "visit") return "You met up";
  const verb = c.type === "call" ? "called" : "messaged";
  const extra =
    c.outcome === "no_answer"
      ? c.direction === "out"
        ? " · no answer"
        : " · missed"
      : c.outcome === "message"
        ? " · left a message"
        : c.durationSec
          ? ` · ${Math.max(1, Math.round(c.durationSec / 60))} min`
          : "";
  return `${who} ${verb}${VIA[c.channel]}${extra}`;
}

export function ContactHistory({ personId, name }: { personId: string; name: string }) {
  const history = useQuery(contactsQuery(personId));
  const queryClient = useQueryClient();
  const [removing, setRemoving] = useState<string | null>(null);

  const remove = useMutation({
    mutationFn: async (id: string) => unwrap(await api.contacts[":id"].$delete({ param: { id } })),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["people"] });
      toast.success("Removed from the history.");
    },
    onError: (err) => toast.error(err.message),
  });

  return (
    <Card>
      <CardHeader>
        <CardTitle>History</CardTitle>
      </CardHeader>
      <CardContent>
        {history.isPending ? (
          <p className="text-muted-foreground text-sm">Loading…</p>
        ) : history.isError ? (
          <p className="text-destructive text-sm">Couldn't load the history.</p>
        ) : history.data.length === 0 ? (
          <p className="text-muted-foreground text-sm">
            Nothing logged yet. Calls and messages you log will show here.
          </p>
        ) : (
          <ul className="grid gap-3">
            {history.data.map((c) => {
              const Icon =
                c.type === "visit"
                  ? Users
                  : c.type === "text"
                    ? MessageCircle
                    : c.outcome === "no_answer"
                      ? PhoneMissed
                      : Phone;
              return (
                <li key={c.id} className="flex items-start gap-3 text-sm">
                  <Icon className="text-muted-foreground mt-0.5 size-4 shrink-0" aria-hidden />
                  <div className="grid min-w-0 flex-1 gap-0.5">
                    <span>{describeContact(c, name)}</span>
                    <span className="text-muted-foreground text-xs">
                      {formatWhen(c.at)}
                      {c.source === "tasker" && " · logged automatically"}
                    </span>
                    {c.note && <p className="mt-1 whitespace-pre-line">{c.note}</p>}
                  </div>
                  <Button
                    variant="ghost"
                    size="icon"
                    className="size-8"
                    aria-label="Remove this entry"
                    onClick={() => setRemoving(c.id)}
                  >
                    <Trash2 className="size-4" aria-hidden />
                  </Button>
                </li>
              );
            })}
          </ul>
        )}
      </CardContent>

      <AlertDialog open={removing !== null} onOpenChange={(open) => !open && setRemoving(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Remove this entry?</AlertDialogTitle>
            <AlertDialogDescription>
              If it's the most recent one, their rhythm goes back to how it was before it.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep it</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              onClick={() => removing && remove.mutate(removing)}
            >
              Remove
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Card>
  );
}
