import { type IsoDate, localToday } from "@pa/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Plus, Trash2, Undo2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { api, unwrap } from "@/lib/api";
import { formatDay } from "@/lib/format";
import { followUpsQuery } from "@/lib/queries";

/** "From Tue 15 Dec", "Next time you talk", or "Now" once its date has come. */
export function followUpWhen(dueAfter: IsoDate | null, today: IsoDate): string {
  if (dueAfter === null) return "Next time you talk";
  if (dueAfter <= today) return "Now";
  return `From ${formatDay(dueAfter, today).replace(/^Tomorrow$/, "tomorrow")}`;
}

/** Things to bring up with someone, optionally from a date ("ask about the interview after the 15th"). */
export function FollowUpsCard({
  personId,
  name,
  userTimeZone,
}: {
  personId: string;
  name: string;
  userTimeZone: string;
}) {
  const list = useQuery(followUpsQuery(personId));
  const queryClient = useQueryClient();
  const [adding, setAdding] = useState(false);
  const [text, setText] = useState("");
  const [dueAfter, setDueAfter] = useState("");
  const today = localToday(new Date(), userTimeZone);
  const refresh = () => queryClient.invalidateQueries({ queryKey: ["people"] }); // and the plan

  const add = useMutation({
    mutationFn: async () =>
      unwrap(
        await api.people[":id"]["follow-ups"].$post({
          param: { id: personId },
          json: { text, dueAfter: dueAfter || null },
        }),
      ),
    onSuccess: async () => {
      setText("");
      setDueAfter("");
      setAdding(false);
      await refresh();
      toast.success(
        dueAfter
          ? `Noted. ${name} will come up from ${formatDay(dueAfter, today)}.`
          : "Noted for next time.",
      );
    },
    onError: (err) => toast.error(err.message),
  });

  const tick = useMutation({
    mutationFn: async ({ id, done }: { id: string; done: boolean }) =>
      unwrap(await api["follow-ups"][":id"].$patch({ param: { id }, json: { done } })),
    onSuccess: refresh,
    onError: (err) => toast.error(err.message),
  });

  const remove = useMutation({
    mutationFn: async (id: string) =>
      unwrap(await api["follow-ups"][":id"].$delete({ param: { id } })),
    onSuccess: refresh,
    onError: (err) => toast.error(err.message),
  });

  const rows = list.data ?? [];
  const open = rows.filter((f) => f.doneAt === null);
  const done = rows.filter((f) => f.doneAt !== null);

  return (
    <Card>
      <CardHeader>
        <CardTitle>To follow up</CardTitle>
        <CardDescription>
          Things to ask about. Give one a date and {name} comes up around then.
        </CardDescription>
      </CardHeader>
      <CardContent className="grid gap-3">
        {list.isPending ? (
          <p className="text-muted-foreground text-sm">Loading…</p>
        ) : list.isError ? (
          <p className="text-destructive text-sm">Couldn't load these just now.</p>
        ) : (
          <>
            {open.length === 0 && !adding && (
              <p className="text-muted-foreground text-sm">Nothing yet.</p>
            )}
            {open.length > 0 && (
              <ul className="grid gap-2">
                {open.map((f) => (
                  <li key={f.id} className="flex items-start gap-2">
                    <div className="grid min-w-0 flex-1">
                      <span className="text-sm">{f.text}</span>
                      <span className="text-muted-foreground text-xs">
                        {followUpWhen(f.dueAfter, today)}
                      </span>
                    </div>
                    <Button
                      size="sm"
                      variant="ghost"
                      aria-label={`Done: ${f.text}`}
                      disabled={tick.isPending}
                      onClick={() => tick.mutate({ id: f.id, done: true })}
                    >
                      <Check aria-hidden />
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      aria-label={`Remove: ${f.text}`}
                      disabled={remove.isPending}
                      onClick={() => remove.mutate(f.id)}
                    >
                      <Trash2 aria-hidden />
                    </Button>
                  </li>
                ))}
              </ul>
            )}
            {adding ? (
              <form
                className="grid gap-3"
                onSubmit={(e) => {
                  e.preventDefault();
                  if (text.trim()) add.mutate();
                }}
              >
                <div className="grid gap-1.5">
                  <Label htmlFor="follow-up-text">What to ask about</Label>
                  <Input
                    id="follow-up-text"
                    placeholder="e.g. Ask how the interview went"
                    maxLength={200}
                    value={text}
                    onChange={(e) => setText(e.target.value)}
                    autoFocus
                  />
                </div>
                <div className="grid gap-1.5">
                  <Label htmlFor="follow-up-date">From (optional)</Label>
                  <Input
                    id="follow-up-date"
                    type="date"
                    min={today}
                    value={dueAfter}
                    onChange={(e) => setDueAfter(e.target.value)}
                  />
                  <p className="text-muted-foreground text-xs">
                    Leave it empty for "next time we talk".
                  </p>
                </div>
                <div className="flex gap-2">
                  <Button type="submit" disabled={!text.trim() || add.isPending}>
                    Save
                  </Button>
                  <Button type="button" variant="ghost" onClick={() => setAdding(false)}>
                    Cancel
                  </Button>
                </div>
              </form>
            ) : (
              <Button
                variant="outline"
                className="justify-self-start"
                onClick={() => setAdding(true)}
              >
                <Plus aria-hidden /> Add a follow-up
              </Button>
            )}
            {done.length > 0 && (
              <details className="text-sm">
                <summary className="text-muted-foreground cursor-pointer text-xs">
                  Talked about ({done.length})
                </summary>
                <ul className="mt-2 grid gap-1">
                  {done.map((f) => (
                    <li key={f.id} className="flex items-center gap-2">
                      <span className="text-muted-foreground flex-1 line-through">{f.text}</span>
                      <Button
                        size="sm"
                        variant="ghost"
                        aria-label={`Not done yet: ${f.text}`}
                        onClick={() => tick.mutate({ id: f.id, done: false })}
                      >
                        <Undo2 aria-hidden />
                      </Button>
                    </li>
                  ))}
                </ul>
              </details>
            )}
          </>
        )}
      </CardContent>
    </Card>
  );
}
