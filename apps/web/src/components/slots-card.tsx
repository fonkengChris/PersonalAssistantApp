import type { ContactMode, SlotCreate } from "@pa/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus } from "lucide-react";
import { type FormEvent, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { api, unwrap } from "@/lib/api";
import { refreshSlots, slotsQuery } from "@/lib/queries";

const DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
const LENGTHS = [15, 20, 30, 45, 60, 90, 120];

type Slot = {
  id: string;
  weekday: number;
  startTime: string;
  lengthMin: number;
  allowedModes: ContactMode[];
  active: boolean;
};

/** "19:00" + 45 → "19:45" (wrapping past midnight). */
function endTime(start: string, lengthMin: number): string {
  const [h = 0, m = 0] = start.split(":").map(Number);
  const total = (h * 60 + m + lengthMin) % 1440;
  return `${String(Math.floor(total / 60)).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`;
}

const modesLabel = (m: readonly ContactMode[]) =>
  m.length === 2 ? "calls and messages" : m[0] === "call" ? "calls only" : "messages only";

/** Settings: the weekly times you can give to calls and messages. */
export function SlotsCard() {
  const slots = useQuery(slotsQuery);
  const queryClient = useQueryClient();
  const [editing, setEditing] = useState<string | "new" | null>(null);

  const save = useMutation({
    mutationFn: async ({ id, body }: { id?: string; body: SlotCreate }) =>
      unwrap(
        id
          ? await api.slots[":id"].$patch({ param: { id }, json: body })
          : await api.slots.$post({ json: body }),
      ),
    onSuccess: async () => {
      setEditing(null);
      await refreshSlots(queryClient);
    },
    onError: (err) => toast.error(err.message),
  });

  const patch = useMutation({
    mutationFn: async ({ id, active }: { id: string; active: boolean }) =>
      unwrap(await api.slots[":id"].$patch({ param: { id }, json: { active } })),
    onSuccess: () => refreshSlots(queryClient),
    onError: (err) => toast.error(err.message),
  });

  const remove = useMutation({
    mutationFn: async (id: string) => unwrap(await api.slots[":id"].$delete({ param: { id } })),
    onSuccess: async () => {
      await refreshSlots(queryClient);
      toast.success("Slot removed.");
    },
    onError: (err) => toast.error(err.message),
  });

  return (
    <Card>
      <CardHeader>
        <CardTitle>Your weekly time</CardTitle>
        <CardDescription>
          The times each week you could call or message people, in your time. The planner fills them
          for you.
        </CardDescription>
      </CardHeader>
      <CardContent className="grid gap-3">
        {slots.isPending ? (
          <p className="text-muted-foreground text-sm">Loading…</p>
        ) : slots.isError ? (
          <p className="text-destructive text-sm">Couldn't load your slots.</p>
        ) : (
          <>
            {slots.data.length === 0 && editing !== "new" && (
              <p className="text-muted-foreground text-sm">
                No slots yet. Start with a couple of evenings, or a weekend morning.
              </p>
            )}
            <ul className="grid gap-2">
              {slots.data.map((s) =>
                editing === s.id ? (
                  <li key={s.id}>
                    <SlotForm
                      initial={s}
                      busy={save.isPending}
                      submitLabel="Save"
                      onCancel={() => setEditing(null)}
                      onSubmit={(body) => save.mutate({ id: s.id, body })}
                    />
                  </li>
                ) : (
                  <li key={s.id} className="flex items-center gap-2 text-sm">
                    <div className={`grid min-w-0 flex-1 ${s.active ? "" : "opacity-60"}`}>
                      <span className="font-medium">
                        {DAYS[s.weekday - 1]?.slice(0, 3)} {s.startTime}–
                        {endTime(s.startTime, s.lengthMin)}
                      </span>
                      <span className="text-muted-foreground text-xs">
                        {s.lengthMin} min · {modesLabel(s.allowedModes)}
                        {!s.active && " · paused"}
                      </span>
                    </div>
                    <Button variant="ghost" size="sm" onClick={() => setEditing(s.id)}>
                      Edit
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      disabled={patch.isPending}
                      onClick={() => patch.mutate({ id: s.id, active: !s.active })}
                    >
                      {s.active ? "Pause" : "Resume"}
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      disabled={remove.isPending}
                      onClick={() => remove.mutate(s.id)}
                      aria-label={`Remove ${DAYS[s.weekday - 1]} ${s.startTime}`}
                    >
                      Remove
                    </Button>
                  </li>
                ),
              )}
            </ul>
            {editing === "new" ? (
              <SlotForm
                busy={save.isPending}
                submitLabel="Add slot"
                onCancel={() => setEditing(null)}
                onSubmit={(body) => save.mutate({ body })}
              />
            ) : (
              <Button variant="outline" onClick={() => setEditing("new")}>
                <Plus aria-hidden /> Add a slot
              </Button>
            )}
          </>
        )}
      </CardContent>
    </Card>
  );
}

function SlotForm({
  initial,
  busy,
  submitLabel,
  onSubmit,
  onCancel,
}: {
  initial?: Slot;
  busy: boolean;
  submitLabel: string;
  onSubmit: (body: SlotCreate) => void;
  onCancel: () => void;
}) {
  const [weekday, setWeekday] = useState(String(initial?.weekday ?? 1));
  const [startTime, setStartTime] = useState(initial?.startTime ?? "19:00");
  const [lengthMin, setLengthMin] = useState(String(initial?.lengthMin ?? 30));
  const [calls, setCalls] = useState(initial ? initial.allowedModes.includes("call") : true);
  const [texts, setTexts] = useState(initial ? initial.allowedModes.includes("text") : true);
  const lengths = LENGTHS.includes(Number(lengthMin)) ? LENGTHS : [...LENGTHS, Number(lengthMin)];

  function submit(e: FormEvent) {
    e.preventDefault();
    const allowedModes: ContactMode[] = [
      ...(calls ? ["call" as const] : []),
      ...(texts ? ["text" as const] : []),
    ];
    onSubmit({ weekday: Number(weekday), startTime, lengthMin: Number(lengthMin), allowedModes });
  }

  return (
    <form onSubmit={submit} className="bg-muted/40 grid gap-3 rounded-lg border p-3">
      <div className="grid grid-cols-2 gap-2">
        <div className="grid gap-1.5">
          <Label htmlFor="slot-day">Day</Label>
          <Select value={weekday} onValueChange={setWeekday}>
            <SelectTrigger id="slot-day" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {DAYS.map((d, i) => (
                <SelectItem key={d} value={String(i + 1)}>
                  {d}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor="slot-start">Starts</Label>
          <Input
            id="slot-start"
            type="time"
            value={startTime}
            onChange={(e) => setStartTime(e.target.value)}
            required
          />
        </div>
      </div>
      <div className="grid gap-1.5">
        <Label htmlFor="slot-length">How long</Label>
        <Select value={lengthMin} onValueChange={setLengthMin}>
          <SelectTrigger id="slot-length" className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {lengths.map((l) => (
              <SelectItem key={l} value={String(l)}>
                {l < 60 ? `${l} minutes` : l === 60 ? "1 hour" : `${l / 60} hours`}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <fieldset className="flex gap-4 text-sm">
        <legend className="sr-only">Good for</legend>
        <label className="flex items-center gap-2">
          <input
            type="checkbox"
            className="size-4 accent-current"
            checked={calls}
            onChange={(e) => setCalls(e.target.checked)}
          />
          Calls
        </label>
        <label className="flex items-center gap-2">
          <input
            type="checkbox"
            className="size-4 accent-current"
            checked={texts}
            onChange={(e) => setTexts(e.target.checked)}
          />
          Messages
        </label>
      </fieldset>
      {!calls && !texts && (
        <p role="alert" className="text-destructive text-sm">
          Choose calls, messages or both.
        </p>
      )}
      <div className="flex gap-2">
        <Button type="submit" disabled={busy || (!calls && !texts) || !startTime}>
          {submitLabel}
        </Button>
        <Button type="button" variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
