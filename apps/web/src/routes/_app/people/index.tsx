import { DEFAULTS, dueRatio, isAbroadNumber } from "@pa/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { ChevronRight, Contact, Globe, Plus, Search } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { z } from "zod";
import { CapacityNote } from "@/components/capacity-card";
import { Chip } from "@/components/chip";
import { EmptyState, Page } from "@/components/page";
import { RingAvatar } from "@/components/ring-avatar";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { api, unwrap } from "@/lib/api";
import { canPickContacts } from "@/lib/contacts";
import { describeRhythm, timeIn } from "@/lib/format";
import { circlesQuery, meQuery, peopleQuery } from "@/lib/queries";

export const Route = createFileRoute("/_app/people/")({
  validateSearch: z.object({
    circle: z.string().optional(),
    q: z.string().optional(),
    abroad: z.boolean().optional(),
  }),
  component: People,
});

function People() {
  const search = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  const people = useQuery(peopleQuery);
  const circles = useQuery(circlesQuery);
  const me = useQuery(meQuery);
  const queryClient = useQueryClient();
  const [selected, setSelected] = useState<Set<string> | null>(null);
  const [target, setTarget] = useState("");

  const move = useMutation({
    mutationFn: async () =>
      unwrap(
        await api.people.circle.$post({
          json: { ids: [...(selected ?? [])], circleId: target, useCircleRhythm: true },
        }),
      ),
    onSuccess: async ({ moved }) => {
      await queryClient.invalidateQueries({ queryKey: ["people"] });
      const name = circles.data?.find((c) => c.id === target)?.name ?? "the circle";
      toast.success(`${moved === 1 ? "1 person" : `${moved} people`} moved to ${name}.`);
      setSelected(null);
      setTarget("");
    },
    onError: (err) => toast.error(err.message),
  });

  if (people.isPending || circles.isPending) {
    return (
      <Page title="People">
        <p className="text-muted-foreground text-sm">Loading…</p>
      </Page>
    );
  }
  if (people.isError || circles.isError) {
    return (
      <Page title="People">
        <p className="text-destructive text-sm">Couldn't load your people. Please try again.</p>
      </Page>
    );
  }

  const userTz = me.data?.settings?.timeZone ?? DEFAULTS.timeZone;
  const setSearch = (patch: Partial<typeof search>) =>
    navigate({ search: (s) => ({ ...s, ...patch }), replace: true });

  /** Lives in another time zone, or has a number from abroad but is still on yours. */
  const needsTimeZone = (p: (typeof people.data)[number]) =>
    p.timeZone === userTz && !!p.phoneE164 && isAbroadNumber(p.phoneE164);
  const isAbroad = (p: (typeof people.data)[number]) => p.timeZone !== userTz || needsTimeZone(p);

  const q = (search.q ?? "").trim().toLowerCase();
  const shown = people.data.filter(
    (p) =>
      (!search.circle || p.circleId === search.circle) &&
      (!search.abroad || isAbroad(p)) &&
      (!q || p.name.toLowerCase().includes(q) || (p.notes ?? "").toLowerCase().includes(q)),
  );
  const circleRank = new Map(circles.data.map((c, i) => [c.id, i]));
  const now = new Date();
  const groups = circles.data
    .map((circle) => ({ circle, rows: shown.filter((p) => p.circleId === circle.id) }))
    .filter((g) => g.rows.length > 0);
  const abroadCount = people.data.filter(isAbroad).length;
  const filtering = !!(search.circle || search.abroad || q);

  const toggle = (id: string) =>
    setSelected((s) => {
      const next = new Set(s);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const actions = (
    <div className="flex gap-2">
      <Link to="/people/new" className={buttonVariants({ className: "flex-1" })}>
        <Plus aria-hidden /> Add someone
      </Link>
      {canPickContacts() && (
        <Link to="/people/import" className={buttonVariants({ variant: "outline" })}>
          <Contact aria-hidden /> From contacts
        </Link>
      )}
    </div>
  );

  if (people.data.length === 0) {
    return (
      <Page title="People" intro="Everyone you want to stay close to, by circle.">
        {actions}
        <EmptyState>
          {canPickContacts()
            ? "No one here yet. Pick people from your contacts, or add them one by one."
            : "No one here yet. Add the people you'd like to keep in touch with. (On an Android phone you can pick them straight from your contacts.)"}
        </EmptyState>
      </Page>
    );
  }

  return (
    <Page
      title="People"
      intro={`${people.data.length} ${people.data.length === 1 ? "person" : "people"} you'd like to stay close to.`}
    >
      <CapacityNote />
      {actions}

      <div className="grid gap-2">
        <div className="relative">
          <Search
            className="text-muted-foreground pointer-events-none absolute inset-y-0 left-3 my-auto size-4"
            aria-hidden
          />
          <Input
            type="search"
            aria-label="Search people"
            placeholder="Search names and notes"
            className="pl-9"
            value={search.q ?? ""}
            onChange={(e) => setSearch({ q: e.target.value || undefined })}
          />
        </div>
        <fieldset className="flex flex-wrap gap-1.5">
          <legend className="sr-only">Filter by circle</legend>
          <Chip active={!search.circle} onClick={() => setSearch({ circle: undefined })}>
            All
          </Chip>
          {circles.data.map((c) => (
            <Chip
              key={c.id}
              active={search.circle === c.id}
              onClick={() => setSearch({ circle: search.circle === c.id ? undefined : c.id })}
            >
              {c.name}
            </Chip>
          ))}
          {abroadCount > 0 && (
            <Chip
              active={!!search.abroad}
              onClick={() => setSearch({ abroad: search.abroad ? undefined : true })}
            >
              <Globe className="size-3.5" aria-hidden /> Abroad
            </Chip>
          )}
        </fieldset>
      </div>

      <div className="flex justify-end">
        <Button
          variant="ghost"
          size="sm"
          onClick={() => {
            setSelected(selected ? null : new Set());
            setTarget("");
          }}
        >
          {selected ? "Done" : "Choose several"}
        </Button>
      </div>

      {groups.length === 0 && (
        <EmptyState>
          {filtering ? "No one matches. Try another filter." : "No one here yet."}
        </EmptyState>
      )}

      {groups.map(({ circle, rows }) => (
        <section key={circle.id} aria-labelledby={`circle-${circle.id}`} className="grid gap-2">
          <div className="flex items-baseline justify-between px-1">
            <h2 id={`circle-${circle.id}`} className="text-lg font-bold">
              {circle.name}
            </h2>
            <span className="text-muted-foreground text-sm">
              {rows.length}, {describeRhythm(circle.defaultRhythmDays).toLowerCase()}
            </span>
          </div>
          <Card className="py-0">
            <ul className="divide-y">
              {rows.map((p) => {
                const meta = (
                  <>
                    <RingAvatar
                      name={p.name}
                      ratio={dueRatio(new Date(p.clockStartedAt), p.rhythmDays, now)}
                      circleRank={circleRank.get(p.circleId) ?? 0}
                      circleName={circle.name}
                      size="md"
                    />
                    <div className="grid min-w-0 flex-1 gap-0.5">
                      <span className="font-heading truncate font-bold">{p.name}</span>
                      <span className="text-muted-foreground truncate text-xs">
                        {describeRhythm(p.rhythmDays)}, by {p.mode === "call" ? "call" : "message"}
                        {!p.phoneE164 && !p.whatsappE164 && ", no number yet"}
                      </span>
                    </div>
                  </>
                );
                const abroad = needsTimeZone(p) ? (
                  <Badge variant="secondary">Time zone?</Badge>
                ) : (
                  p.timeZone !== userTz && (
                    <Badge variant="outline" title={p.timeZone}>
                      <Globe aria-hidden /> {timeIn(p.timeZone)} there
                    </Badge>
                  )
                );
                return (
                  <li key={p.id}>
                    {selected ? (
                      <label className="hover:bg-muted/50 flex cursor-pointer items-center gap-3 px-4 py-3">
                        <input
                          type="checkbox"
                          className="size-4 accent-current"
                          checked={selected.has(p.id)}
                          onChange={() => toggle(p.id)}
                        />
                        {meta}
                        {abroad}
                      </label>
                    ) : (
                      <Link
                        to="/people/$personId"
                        params={{ personId: p.id }}
                        className="hover:bg-muted/50 flex items-center gap-3 px-4 py-3"
                      >
                        {meta}
                        {abroad}
                        <ChevronRight
                          className="text-muted-foreground size-4 shrink-0"
                          aria-hidden
                        />
                      </Link>
                    )}
                  </li>
                );
              })}
            </ul>
          </Card>
        </section>
      ))}

      {selected && <div className="h-14" aria-hidden />}
      {selected && (
        <div className="bg-card/95 fixed inset-x-3 bottom-[calc(5.25rem+env(safe-area-inset-bottom))] mx-auto max-w-lg rounded-3xl border p-2 shadow-lg backdrop-blur">
          <div className="mx-auto flex max-w-lg items-center gap-2">
            <Button
              variant="ghost"
              size="sm"
              onClick={() =>
                setSelected(
                  selected.size === shown.length ? new Set() : new Set(shown.map((p) => p.id)),
                )
              }
            >
              {selected.size === shown.length && shown.length > 0 ? "None" : "All"}
            </Button>
            <Select value={target} onValueChange={setTarget}>
              <SelectTrigger aria-label="Move to circle" className="flex-1">
                <SelectValue placeholder={`Move ${selected.size} to…`} />
              </SelectTrigger>
              <SelectContent>
                {circles.data.map((c) => (
                  <SelectItem key={c.id} value={c.id}>
                    {c.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Button
              disabled={selected.size === 0 || !target || move.isPending}
              onClick={() => move.mutate()}
            >
              Move
            </Button>
          </div>
        </div>
      )}
    </Page>
  );
}
