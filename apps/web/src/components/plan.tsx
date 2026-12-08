import { lastTimeLine, localToday } from "@pa/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import type { InferResponseType } from "hono/client";
import { Check, MoreHorizontal, Repeat } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { QuickContact } from "@/components/contact-log";
import { DaylightStrip } from "@/components/daylight-strip";
import { EmptyState } from "@/components/page";
import { RingAvatar } from "@/components/ring-avatar";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet";
import { api, unwrap } from "@/lib/api";
import { formatDay, timeIn } from "@/lib/format";
import { planQuery } from "@/lib/queries";
import { cn } from "@/lib/utils";

export type WeekPlan = InferResponseType<typeof api.plan.$get, 200>;
export type PlanOccurrence = WeekPlan["occurrences"][number];
export type PlanItem = PlanOccurrence["items"][number];

const timeOf = (iso: string | Date) =>
  new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit" }).format(new Date(iso));

/** "Tonight 19:00–19:30", "Thu 10 Dec, 19:00–20:00". */
export function occurrenceLabel(o: PlanOccurrence, today: string): string {
  const day = formatDay(o.occursOn, today);
  return `${day === "Today" ? "Today" : day}, ${timeOf(o.start)}–${timeOf(o.end)}`;
}

/** Something to talk about: their follow-ups, and the note from last time. */
function TalkAbout({ context, onCard }: { context: PlanItem["context"]; onCard: boolean }) {
  const [first, ...rest] = context.followUps;
  if (!first && !context.lastNote) return null;
  return (
    <div
      className={cn(
        "grid gap-0.5 rounded-[14px_14px_14px_4px] px-3 py-2 text-sm",
        onCard ? "bg-muted" : "bg-card",
      )}
    >
      {first && (
        <span>
          {first.text}
          {rest.length > 0 && (
            <span className="text-muted-foreground"> (and {rest.length} more)</span>
          )}
        </span>
      )}
      {context.lastNote && (
        <span className="text-muted-foreground italic">{lastTimeLine(context.lastNote.text)}</span>
      )}
    </div>
  );
}

const refreshPlan = (queryClient: ReturnType<typeof useQueryClient>) =>
  queryClient.invalidateQueries({ queryKey: planQuery.queryKey });

/** "Africa/Douala" → "Douala". */
const placeOf = (timeZone: string) => (timeZone.split("/").pop() ?? timeZone).replace(/_/g, " ");

/** One person in a slot: their ring, who, why, their time, and what to do. */
export function PlanItemRow({
  item,
  userTimeZone,
  actions,
  onMore,
  onCard = true,
}: {
  item: PlanItem;
  userTimeZone: string;
  /** Show call/message and skip (planned items in a slot that hasn't passed). */
  actions: boolean;
  onMore?: () => void;
  /** Inside a card (This week) rather than straight on the page (Today). */
  onCard?: boolean;
}) {
  const queryClient = useQueryClient();
  const skip = useMutation({
    mutationFn: async () =>
      unwrap(await api.plan.items[":id"].skip.$post({ param: { id: item.id } })),
    onSuccess: async ({ carriedTo }) => {
      await refreshPlan(queryClient);
      const when = carriedTo
        ? carriedTo.occursOn === localToday(new Date(), userTimeZone)
          ? "later today"
          : new Intl.DateTimeFormat("en-GB", { weekday: "long", timeZone: "UTC" }).format(
              new Date(`${carriedTo.occursOn}T00:00:00Z`),
            )
        : null;
      toast.success(
        when
          ? `No problem. ${item.person.name} moves to ${when}.`
          : `No problem. ${item.person.name} will come up again soon.`,
      );
    },
    onError: (err) => toast.error(err.message),
  });

  const done = item.status === "done";
  const away = item.person.timeZone !== userTimeZone;

  return (
    <li className={cn("flex", onCard ? "gap-3 p-4" : "gap-4 py-5", done && "opacity-60")}>
      <RingAvatar
        name={item.person.name}
        ratio={done ? 0 : item.dueRatio}
        circleRank={item.person.circleRank}
        circleName={item.person.circleName}
        size={onCard ? "md" : "lg"}
      />
      <div className="grid min-w-0 flex-1 content-start gap-2 pt-1">
        <div className="grid">
          <div className="flex flex-wrap items-baseline justify-between gap-x-3">
            <Link
              to="/people/$personId"
              params={{ personId: item.person.id }}
              className={cn("font-heading text-xl font-bold", done && "line-through")}
            >
              {item.person.name}
            </Link>
            {away && (
              <span className="text-muted-foreground text-sm" title={item.person.timeZone}>
                {timeIn(item.person.timeZone)} in {placeOf(item.person.timeZone)}
              </span>
            )}
          </div>
          <span className="text-muted-foreground text-sm">{item.reason}</span>
          {(item.carried || item.retry || done || item.mode === "text") && (
            <div className="mt-1 flex flex-wrap items-center gap-1.5">
              {item.mode === "text" && <Badge variant="outline">a message</Badge>}
              {item.carried && <Badge variant="secondary">from earlier</Badge>}
              {item.retry && <Badge variant="secondary">trying again</Badge>}
              {done && (
                <span className="text-muted-foreground inline-flex items-center gap-1 text-xs">
                  <Check className="size-3.5" aria-hidden /> done
                </span>
              )}
            </div>
          )}
        </div>
        {item.status === "planned" && <TalkAbout context={item.context} onCard={onCard} />}
        {actions && item.status === "planned" && (
          <div className="flex flex-wrap items-center gap-1.5">
            <QuickContact
              person={item.person}
              mode={item.mode}
              named={!onCard}
              className={cn("h-11 rounded-full font-bold", onCard ? "px-4" : "px-5")}
            />
            <Button
              variant="ghost"
              className={cn("text-muted-foreground h-11 rounded-full", onCard ? "px-2" : "px-3")}
              disabled={skip.isPending}
              onClick={() => skip.mutate()}
            >
              Not this time
            </Button>
            {onMore && (
              <Button
                variant="ghost"
                className="size-11 rounded-full"
                onClick={onMore}
                aria-label={`More for ${item.person.name}`}
              >
                <MoreHorizontal aria-hidden />
              </Button>
            )}
          </div>
        )}
      </div>
    </li>
  );
}

/** The Today screen's people part: the slot happening now or next, and a few extras. */
export function TodayPeople() {
  const plan = useQuery(planQuery);
  const queryClient = useQueryClient();
  const skipSlot = useMutation({
    mutationFn: async (o: PlanOccurrence) =>
      unwrap(
        await api.plan["skip-slot"].$post({ json: { slotId: o.slotId, occursOn: o.occursOn } }),
      ),
    onSuccess: async ({ carried }) => {
      await refreshPlan(queryClient);
      toast.success(
        carried > 0
          ? "That's fine. Everyone moves to a later slot."
          : "That's fine. They'll come up again soon.",
      );
    },
    onError: (err) => toast.error(err.message),
  });

  if (plan.isPending)
    return <p className="text-muted-foreground text-sm">Getting your plan ready…</p>;
  if (plan.isError)
    return <p className="text-destructive text-sm">Couldn't load your plan just now.</p>;
  const w = plan.data;

  if (!w.hasPeople) {
    return (
      <EmptyState>
        Add the people you'd like to keep in touch with, and they'll show up here.{" "}
        <Link to="/people" className="underline">
          Go to People
        </Link>
      </EmptyState>
    );
  }
  if (!w.hasSlots) {
    return (
      <EmptyState>
        Tell the app when you have time for calls and messages, and it'll plan who to reach.{" "}
        <Link to="/settings" className="underline">
          Add your weekly time
        </Link>
      </EmptyState>
    );
  }

  const focus = w.occurrences.find((o) => o.key === w.focusKey);
  if (!focus) {
    return <EmptyState>Nothing more planned this week. Enjoy it.</EmptyState>;
  }
  const visible = focus.items.filter((i) => i.status === "planned" || i.status === "done");
  const open = visible.filter((i) => i.status === "planned");
  const label =
    focus.state === "now"
      ? `Now, until ${timeOf(focus.end)}`
      : `Next: ${occurrenceLabel(focus, w.today)}`;

  return (
    <>
      {w.shortfall && <ShortfallNote />}
      <DaylightStrip
        people={visible.map((i) => i.person)}
        userTimeZone={w.timeZone}
        at={focus.state === "now" ? "now" : new Date(focus.start)}
      />

      <section aria-labelledby="slot-heading" className="grid gap-1">
        <h2 id="slot-heading" className="text-xl font-bold">
          {label}
        </h2>
        <p className="text-muted-foreground text-sm">
          {visible.length === 0
            ? "Nobody's due for this slot. Enjoy the time, or see the ideas below."
            : open.length === 0
              ? "All done for this slot. Lovely."
              : `${open.length === 1 ? "One person" : `${open.length} people`} to get in touch with.`}
        </p>
        {visible.length > 0 && (
          <ul className="divide-airmail">
            {visible.map((i) => (
              <PlanItemRow key={i.id} item={i} userTimeZone={w.timeZone} actions onCard={false} />
            ))}
          </ul>
        )}
        <div className="flex flex-wrap justify-between gap-2">
          <Link to="/week" className={buttonVariants({ variant: "ghost", size: "sm" })}>
            See the whole week
          </Link>
          {open.length > 0 && (
            <Button
              variant="ghost"
              size="sm"
              disabled={skipSlot.isPending}
              onClick={() => skipSlot.mutate(focus)}
            >
              Skip the whole slot
            </Button>
          )}
        </div>
      </section>

      {w.bonus.length > 0 && (
        <section aria-labelledby="bonus-heading" className="bg-card grid gap-1 rounded-3xl p-5">
          <h2 id="bonus-heading" className="text-lg font-bold">
            If you have a few more minutes
          </h2>
          <p className="text-muted-foreground text-sm">Optional extras. No pressure at all.</p>
          <ul className="mt-2 divide-y">
            {w.bonus.map((b) => (
              <li key={b.person.id} className="flex items-center gap-3 py-3">
                <RingAvatar
                  name={b.person.name}
                  ratio={b.dueRatio}
                  circleRank={b.person.circleRank}
                  circleName={b.person.circleName}
                  size="md"
                />
                <div className="grid min-w-0 flex-1">
                  <Link
                    to="/people/$personId"
                    params={{ personId: b.person.id }}
                    className="font-heading font-bold"
                  >
                    {b.person.name}
                  </Link>
                  <span className="text-muted-foreground text-xs">{b.reason}</span>
                  <TalkAbout context={b.context} onCard />
                </div>
                <QuickContact
                  person={b.person}
                  mode={b.mode}
                  className="h-11 rounded-full px-4 font-bold"
                />
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}

/**
 * Shown when slots have kept slipping for two weeks: not a nag, just the capacity check again,
 * since the plan may be asking for more time than there is.
 */
function ShortfallNote() {
  return (
    <Link
      to="/settings"
      hash="capacity"
      className="bg-muted hover:bg-muted/70 block rounded-xl px-4 py-3 text-sm"
    >
      <span className="font-medium">Lately there's been more planned than time allows.</span>{" "}
      <span className="text-muted-foreground">
        That's completely normal. Have a look at whether it all fits, and adjust if you'd like.
      </span>
    </Link>
  );
}

/** For This week: skip, move to another slot, or swap in someone else. */
export function ItemActionsSheet({
  item,
  occurrences,
  today,
  onClose,
}: {
  item: { item: PlanItem; occurrence: PlanOccurrence } | null;
  occurrences: PlanOccurrence[];
  today: string;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const [swapping, setSwapping] = useState(false);
  const id = item?.item.id ?? "";

  const swaps = useQuery({
    queryKey: ["people", "plan", "swaps", id],
    queryFn: async () => unwrap(await api.plan.items[":id"].swaps.$get({ param: { id } })),
    enabled: !!item && swapping,
  });

  const change = useMutation({
    mutationFn: async (json: { slotId?: string; occursOn?: string; personId?: string }) =>
      unwrap(await api.plan.items[":id"].$patch({ param: { id }, json })),
    onSuccess: async () => {
      await refreshPlan(queryClient);
      setSwapping(false);
      onClose();
      toast.success("Plan updated.");
    },
    onError: (err) => toast.error(err.message),
  });

  const targets = occurrences.filter(
    (o) =>
      o.state !== "past" &&
      o.key !== item?.occurrence.key &&
      !o.items.some((i) => i.person.id === item?.item.person.id),
  );

  return (
    <Sheet
      open={item !== null}
      onOpenChange={(open) => {
        if (!open) {
          setSwapping(false);
          onClose();
        }
      }}
    >
      <SheetContent>
        <div className="grid gap-1">
          <SheetTitle>{item?.item.person.name}</SheetTitle>
          <SheetDescription>{item && occurrenceLabel(item.occurrence, today)}</SheetDescription>
        </div>
        {swapping ? (
          <div className="grid gap-2">
            <p className="text-sm font-medium">Swap in someone else</p>
            {swaps.isPending ? (
              <p className="text-muted-foreground text-sm">Finding people…</p>
            ) : swaps.isError || swaps.data.length === 0 ? (
              <p className="text-muted-foreground text-sm">Nobody else is free for this slot.</p>
            ) : (
              swaps.data.map((p) => (
                <Button
                  key={p.id}
                  variant="outline"
                  className="justify-between"
                  disabled={change.isPending}
                  onClick={() => change.mutate({ personId: p.id })}
                >
                  <span>{p.name}</span>
                  <span className="text-muted-foreground text-xs">
                    {p.circleName}
                    {p.status !== "not_due" && " · due"}
                  </span>
                </Button>
              ))
            )}
            <Button variant="ghost" onClick={() => setSwapping(false)}>
              Back
            </Button>
          </div>
        ) : (
          <div className="grid gap-2">
            <Button variant="outline" onClick={() => setSwapping(true)}>
              <Repeat aria-hidden /> Swap in someone else
            </Button>
            {targets.length > 0 && <p className="mt-2 text-sm font-medium">Move to</p>}
            {targets.map((o) => (
              <Button
                key={o.key}
                variant="outline"
                disabled={change.isPending}
                onClick={() => change.mutate({ slotId: o.slotId, occursOn: o.occursOn })}
              >
                {occurrenceLabel(o, today)}
              </Button>
            ))}
          </div>
        )}
      </SheetContent>
    </Sheet>
  );
}
