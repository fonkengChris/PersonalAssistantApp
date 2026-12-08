import type { CircleCreate, CircleUpdate, ContactMode } from "@pa/shared";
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
import { describeRhythm } from "@/lib/format";
import { circlesQuery, peopleQuery } from "@/lib/queries";

type Circle = {
  id: string;
  name: string;
  defaultRhythmDays: number;
  defaultMode: ContactMode;
  closenessWeight: number;
};

/** Settings: each circle's name, default rhythm and mode, and how much it weighs in planning. */
export function CirclesCard() {
  const circles = useQuery(circlesQuery);
  const [editing, setEditing] = useState<string | "new" | null>(null);

  return (
    <Card>
      <CardHeader>
        <CardTitle>Circles</CardTitle>
        <CardDescription>How often you'd like to be in touch with each circle.</CardDescription>
      </CardHeader>
      <CardContent>
        {circles.isPending ? (
          <p className="text-muted-foreground text-sm">Loading…</p>
        ) : circles.isError ? (
          <p className="text-destructive text-sm">Couldn't load your circles. Please try again.</p>
        ) : (
          <ul className="grid gap-2 text-sm">
            {circles.data.map((c) =>
              editing === c.id ? (
                <li key={c.id}>
                  <CircleForm circle={c} onDone={() => setEditing(null)} />
                </li>
              ) : (
                <li key={c.id} className="flex items-center gap-2">
                  <div className="grid min-w-0 flex-1">
                    <span className="font-medium">{c.name}</span>
                    <span className="text-muted-foreground text-xs">
                      {describeRhythm(c.defaultRhythmDays)} by{" "}
                      {c.defaultMode === "call" ? "call" : "message"} · weight {c.closenessWeight}
                    </span>
                  </div>
                  <Button variant="ghost" size="sm" onClick={() => setEditing(c.id)}>
                    Edit
                  </Button>
                </li>
              ),
            )}
            <li>
              {editing === "new" ? (
                <CircleForm onDone={() => setEditing(null)} />
              ) : (
                <Button variant="outline" className="mt-1 w-full" onClick={() => setEditing("new")}>
                  <Plus aria-hidden /> Add a circle
                </Button>
              )}
            </li>
          </ul>
        )}
      </CardContent>
    </Card>
  );
}

/** Edits `circle`, or adds a new one when it's left out. */
function CircleForm({ circle, onDone }: { circle?: Circle; onDone: () => void }) {
  const queryClient = useQueryClient();
  const people = useQuery(peopleQuery);
  const [name, setName] = useState(circle?.name ?? "");
  const [rhythm, setRhythm] = useState(String(circle?.defaultRhythmDays ?? 30));
  const [mode, setMode] = useState<ContactMode>(circle?.defaultMode ?? "call");
  const [weight, setWeight] = useState(String(circle?.closenessWeight ?? 1));
  const formId = circle?.id ?? "new";
  const [applyToPeople, setApplyToPeople] = useState(true);

  const rhythmDays = Number(rhythm);
  const weightNum = Number(weight);
  const rhythmOk = /^\d{1,3}$/.test(rhythm) && rhythmDays >= 1 && rhythmDays <= 730;
  const weightOk = weight.trim() !== "" && weightNum >= 0.1 && weightNum <= 5;
  const rhythmChanged = !!circle && rhythmOk && rhythmDays !== circle.defaultRhythmDays;
  const modeChanged = !!circle && mode !== circle.defaultMode;
  const members = circle ? (people.data ?? []).filter((p) => p.circleId === circle.id) : [];

  // Who'd follow the change: people in the circle still on its current rhythm or mode.
  const followers = members.filter(
    (p) =>
      (rhythmChanged && p.rhythmDays === circle?.defaultRhythmDays) ||
      (modeChanged && p.mode === circle?.defaultMode),
  ).length;

  const refresh = () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: circlesQuery.queryKey }),
      queryClient.invalidateQueries({ queryKey: ["people"] }),
    ]);

  const add = useMutation({
    mutationFn: async (body: CircleCreate) => unwrap(await api.circles.$post({ json: body })),
    onSuccess: async (row) => {
      await refresh();
      toast.success(
        `${row.name} added. You can put people in it from their page or the People list.`,
      );
      onDone();
    },
    onError: (err) => toast.error(err.message),
  });

  const remove = useMutation({
    mutationFn: async (id: string) => unwrap(await api.circles[":id"].$delete({ param: { id } })),
    onSuccess: async () => {
      await refresh();
      toast.success(`${circle?.name ?? "Circle"} removed.`);
      onDone();
    },
    onError: (err) => toast.error(err.message),
  });

  const save = useMutation({
    mutationFn: async ({ id, patch }: { id: string; patch: CircleUpdate }) =>
      unwrap(await api.circles[":id"].$patch({ param: { id }, json: patch })),
    onSuccess: async (row) => {
      await refresh();
      toast.success(
        row.peopleUpdated > 0
          ? `${row.name} saved, and ${row.peopleUpdated === 1 ? "1 person" : `${row.peopleUpdated} people`} updated.`
          : `${row.name} saved.`,
      );
      onDone();
    },
    onError: (err) => toast.error(err.message),
  });

  function submit(e: FormEvent) {
    e.preventDefault();
    if (!circle) {
      add.mutate({
        name: name.trim(),
        defaultRhythmDays: rhythmDays,
        defaultMode: mode,
        closenessWeight: weightNum,
      });
      return;
    }
    const patch: CircleUpdate = {};
    if (name.trim() !== circle.name) patch.name = name.trim();
    if (rhythmChanged) patch.defaultRhythmDays = rhythmDays;
    if (modeChanged) patch.defaultMode = mode;
    if (weightNum !== circle.closenessWeight) patch.closenessWeight = weightNum;
    if (Object.keys(patch).length === 0) return onDone();
    if ((rhythmChanged || modeChanged) && applyToPeople) patch.applyToPeople = true;
    save.mutate({ id: circle.id, patch });
  }

  return (
    <form onSubmit={submit} className="bg-muted/40 grid gap-3 rounded-lg border p-3" noValidate>
      <div className="grid gap-1.5">
        <Label htmlFor={`circle-name-${formId}`}>Name</Label>
        <Input
          id={`circle-name-${formId}`}
          value={name}
          maxLength={40}
          onChange={(e) => setName(e.target.value)}
        />
      </div>
      <div className="grid grid-cols-2 gap-2">
        <div className="grid gap-1.5">
          <Label htmlFor={`circle-rhythm-${formId}`}>Every (days)</Label>
          <Input
            id={`circle-rhythm-${formId}`}
            inputMode="numeric"
            value={rhythm}
            onChange={(e) => setRhythm(e.target.value)}
          />
          <p className={rhythmOk ? "text-muted-foreground text-xs" : "text-destructive text-xs"}>
            {rhythmOk ? describeRhythm(rhythmDays) : "1 to 730 days"}
          </p>
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor={`circle-mode-${formId}`}>Usually by</Label>
          <Select value={mode} onValueChange={(v) => setMode(v as ContactMode)}>
            <SelectTrigger id={`circle-mode-${formId}`} className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="call">A call</SelectItem>
              <SelectItem value="text">A message</SelectItem>
            </SelectContent>
          </Select>
        </div>
      </div>
      <div className="grid gap-1.5">
        <Label htmlFor={`circle-weight-${formId}`}>Closeness weight</Label>
        <Input
          id={`circle-weight-${formId}`}
          type="number"
          inputMode="decimal"
          step="0.05"
          min="0.1"
          max="5"
          className="w-28"
          value={weight}
          onChange={(e) => setWeight(e.target.value)}
        />
        <p className={weightOk ? "text-muted-foreground text-xs" : "text-destructive text-xs"}>
          {weightOk
            ? "When several people are due, higher weights come first. The defaults run from 1.5 (Inner) to 0.8."
            : "A number from 0.1 to 5"}
        </p>
      </div>
      {(rhythmChanged || modeChanged) && followers > 0 && (
        <label className="flex items-start gap-2 text-sm">
          <input
            type="checkbox"
            className="mt-0.5 size-4 accent-current"
            checked={applyToPeople}
            onChange={(e) => setApplyToPeople(e.target.checked)}
          />
          <span>
            Also update the {followers === 1 ? "1 person" : `${followers} people`} in {circle?.name}{" "}
            on the current{" "}
            {rhythmChanged && modeChanged ? "rhythm or mode" : rhythmChanged ? "rhythm" : "mode"}.
            <span className="text-muted-foreground block text-xs">
              Anyone you've given their own setting keeps it.
            </span>
          </span>
        </label>
      )}
      <div className="flex gap-2">
        <Button
          type="submit"
          disabled={save.isPending || add.isPending || !rhythmOk || !weightOk || !name.trim()}
        >
          {circle ? "Save" : "Add circle"}
        </Button>
        <Button type="button" variant="ghost" onClick={onDone}>
          Cancel
        </Button>
        {circle && people.data && members.length === 0 && (
          <Button
            type="button"
            variant="ghost"
            className="text-destructive ml-auto"
            disabled={remove.isPending}
            onClick={() => remove.mutate(circle.id)}
          >
            Remove circle
          </Button>
        )}
      </div>
    </form>
  );
}
