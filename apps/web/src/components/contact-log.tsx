import {
  CHANNELS_FOR,
  type ContactChannel,
  type ContactCreate,
  type ContactDirection,
  type ContactOutcome,
  type ContactType,
  firstName,
  MESSAGE_TEMPLATES,
  messageLink,
  whatsappLink,
} from "@pa/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { MessageCircle, MessageSquare, Phone, PhoneIncoming, Users } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Chip } from "@/components/chip";
import { followUpWhen } from "@/components/follow-ups";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet";
import { Textarea } from "@/components/ui/textarea";
import { api, unwrap } from "@/lib/api";
import { followUpsQuery } from "@/lib/queries";
import { cn } from "@/lib/utils";

type Person = { id: string; name: string; phoneE164: string | null; whatsappE164: string | null };

/** What the sheet starts from: which button was tapped. */
type Preset = { type: ContactType; channel: ContactChannel; direction: ContactDirection };

const CHANNEL_LABELS: Record<ContactChannel, string> = {
  phone: "Phone",
  sms: "SMS",
  whatsapp: "WhatsApp",
  in_person: "In person",
};
const TYPE_LABELS: Record<ContactType, string> = { call: "Call", text: "Message", visit: "Met up" };

/**
 * Tapping Call opens the dialler and, behind it, the "Did you get through?" sheet, so it's
 * waiting when you come back. It's also remembered for a couple of hours, in case the phone
 * closed the app during the call.
 */
const PENDING_KEY = "pa.pending-contact";
const PENDING_MS = 2 * 60 * 60 * 1000;

function savePending(personId: string, preset: Preset) {
  try {
    sessionStorage.setItem(PENDING_KEY, JSON.stringify({ personId, preset, at: Date.now() }));
  } catch {}
}
function clearPending() {
  try {
    sessionStorage.removeItem(PENDING_KEY);
  } catch {}
}
function loadPending(personId: string): Preset | null {
  try {
    const raw = sessionStorage.getItem(PENDING_KEY);
    const p = raw ? (JSON.parse(raw) as { personId: string; preset: Preset; at: number }) : null;
    if (p?.personId === personId && Date.now() - p.at < PENDING_MS) return p.preset;
  } catch {}
  return null;
}

/**
 * The "Did you get through?" sheet for one person: `start` opens it with what was tapped (and,
 * with `remember`, keeps it for when you come back from a call); `sheet` renders it.
 */
export function useContactLogger(person: Person) {
  const [preset, setPreset] = useState<Preset | null>(null);

  useEffect(() => {
    const pending = loadPending(person.id);
    if (pending) setPreset(pending);
  }, [person.id]);

  const start = (p: Preset, remember: boolean) => {
    if (remember) savePending(person.id, p);
    setPreset(p);
  };
  const close = () => {
    clearPending();
    setPreset(null);
  };
  return { start, sheet: <LogSheet person={person} preset={preset} onClose={close} /> };
}

/** Call / Message / WhatsApp buttons, "They called me" and friends, and the logging sheet. */
export function ContactActions({ person }: { person: Person }) {
  const { start, sheet } = useContactLogger(person);

  const outgoing = "flex-col h-auto gap-1 rounded-3xl py-3";
  return (
    <>
      {person.phoneE164 || person.whatsappE164 ? (
        <div className="grid grid-cols-3 gap-2">
          {person.phoneE164 && (
            <a
              href={`tel:${person.phoneE164}`}
              className={cn(buttonVariants(), outgoing)}
              onClick={() => start({ type: "call", channel: "phone", direction: "out" }, true)}
            >
              <Phone aria-hidden /> Call
            </a>
          )}
          {person.phoneE164 && (
            <a
              href={`sms:${person.phoneE164}`}
              className={cn(buttonVariants({ variant: "outline" }), outgoing)}
              onClick={() => start({ type: "text", channel: "sms", direction: "out" }, true)}
            >
              <MessageSquare aria-hidden /> Message
            </a>
          )}
          {person.whatsappE164 && (
            <a
              href={whatsappLink(person.whatsappE164)}
              target="_blank"
              rel="noreferrer"
              className={cn(buttonVariants({ variant: "outline" }), outgoing)}
              onClick={() => start({ type: "text", channel: "whatsapp", direction: "out" }, true)}
            >
              <MessageCircle aria-hidden /> WhatsApp
            </a>
          )}
        </div>
      ) : (
        <p className="text-muted-foreground text-sm">
          Add their number to call or message them from here.
        </p>
      )}

      <div className="flex flex-wrap gap-2">
        <Button
          variant="secondary"
          size="sm"
          onClick={() => start({ type: "call", channel: "phone", direction: "in" }, false)}
        >
          <PhoneIncoming aria-hidden /> They called me
        </Button>
        <Button
          variant="secondary"
          size="sm"
          onClick={() => start({ type: "text", channel: "whatsapp", direction: "in" }, false)}
        >
          <MessageCircle aria-hidden /> They messaged me
        </Button>
        <Button
          variant="secondary"
          size="sm"
          onClick={() => start({ type: "visit", channel: "in_person", direction: "out" }, false)}
        >
          <Users aria-hidden /> We met up
        </Button>
      </div>

      {sheet}
    </>
  );
}

/**
 * One compact button for a planned call or message (WhatsApp when that's their number), plus
 * the logging sheet. Used on Today and This week.
 */
export function QuickContact({
  person,
  mode,
  named = false,
  className,
}: {
  person: Person;
  mode: "call" | "text";
  /** "Call Mum" rather than "Call". */
  named?: boolean;
  className?: string;
}) {
  const { start, sheet } = useContactLogger(person);
  const phone = person.phoneE164;
  const wa = person.whatsappE164;
  const link =
    mode === "call"
      ? phone
        ? { href: `tel:${phone}`, channel: "phone" as const, label: "Call" }
        : wa
          ? { href: whatsappLink(wa), channel: "whatsapp" as const, label: "WhatsApp" }
          : null
      : wa
        ? { href: whatsappLink(wa), channel: "whatsapp" as const, label: "Message" }
        : phone
          ? { href: `sms:${phone}`, channel: "sms" as const, label: "Message" }
          : null;
  const Icon = mode === "call" ? Phone : MessageCircle;
  const preset = (channel: ContactChannel): Preset => ({ type: mode, channel, direction: "out" });
  return (
    <>
      {link ? (
        <a
          href={link.href}
          target={link.channel === "whatsapp" ? "_blank" : undefined}
          rel="noreferrer"
          className={cn(buttonVariants({ size: "sm" }), className)}
          onClick={() => start(preset(link.channel), true)}
        >
          <Icon aria-hidden /> {named ? `${link.label} ${person.name.split(" ")[0]}` : link.label}
        </a>
      ) : (
        <Button
          size="sm"
          variant="outline"
          className={className}
          onClick={() => start(preset(mode === "call" ? "phone" : "sms"), false)}
        >
          Log it
        </Button>
      )}
      {sheet}
    </>
  );
}

function LogSheet({
  person,
  preset,
  onClose,
}: {
  person: Person;
  preset: Preset | null;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const [type, setType] = useState<ContactType>("call");
  const [channel, setChannel] = useState<ContactChannel>("phone");
  const [direction, setDirection] = useState<ContactDirection>("out");
  const [note, setNote] = useState("");
  const [noting, setNoting] = useState(false);
  const [ticked, setTicked] = useState<Set<string> | null>(null);
  const [nextText, setNextText] = useState("");
  const [nextDate, setNextDate] = useState("");
  const [planningNext, setPlanningNext] = useState(false);

  const followUps = useQuery({ ...followUpsQuery(person.id), enabled: preset !== null });
  const today = new Intl.DateTimeFormat("en-CA").format(new Date());
  const openFollowUps = (followUps.data ?? []).filter((f) => f.doneAt === null);
  /** Ones whose time has come, ticked to start with: you'll most likely talk about them. */
  const dueIds = openFollowUps
    .filter((f) => f.dueAfter === null || f.dueAfter <= today)
    .map((f) => f.id);
  const tickedIds = ticked ?? new Set(dueIds);

  useEffect(() => {
    if (!preset) return;
    setType(preset.type);
    setChannel(preset.channel);
    setDirection(preset.direction);
    setNote("");
    setNoting(false);
    setTicked(null);
    setNextText("");
    setNextDate("");
    setPlanningNext(false);
  }, [preset]);

  const toggle = (id: string) => {
    const next = new Set(tickedIds);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setTicked(next);
  };

  const undo = useMutation({
    mutationFn: async (id: string) => unwrap(await api.contacts[":id"].$delete({ param: { id } })),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["people"] }), // includes the plan
    onError: (err) => toast.error(err.message),
  });

  const log = useMutation({
    mutationFn: async (body: ContactCreate) =>
      unwrap(await api.people[":id"].contacts.$post({ param: { id: person.id }, json: body })),
    onSuccess: async ({ contact, retry }, body) => {
      onClose();
      await queryClient.invalidateQueries({ queryKey: ["people"] });
      const undoIt = { label: "Undo", onClick: () => undo.mutate(contact.id) };
      // No answer: offer a quick "tried to call" message, with undo still to hand.
      const link =
        body.type === "call" && body.direction === "out" && body.outcome === "no_answer"
          ? messageLink(person, MESSAGE_TEMPLATES.triedToCall(person.name))
          : null;
      toast.success(loggedMessage(person.name, body, retry?.occursOn ?? null), {
        duration: link ? 10_000 : undefined,
        ...(link
          ? {
              action: {
                label: "Send a quick message",
                onClick: () => window.open(link, "_blank", "noreferrer"),
              },
              cancel: undoIt,
            }
          : { action: undoIt }),
      });
    },
    onError: (err) => toast.error(err.message),
  });

  const pickType = (t: ContactType) => {
    setType(t);
    if (!CHANNELS_FOR[t].includes(channel)) {
      const fallback = CHANNELS_FOR[t].find((c) => c === "whatsapp") ?? CHANNELS_FOR[t][0];
      if (fallback) setChannel(fallback);
    }
  };

  const save = (outcome: ContactOutcome) => {
    const talked = outcome !== "no_answer";
    const done = openFollowUps.filter((f) => tickedIds.has(f.id)).map((f) => f.id);
    log.mutate({
      type,
      channel: type === "visit" ? "in_person" : channel,
      direction: type === "visit" ? "out" : direction,
      outcome,
      note: note.trim() || null,
      ...(talked && done.length > 0 ? { followUpsDone: done } : {}),
      ...(nextText.trim() ? { followUp: { text: nextText, dueAfter: nextDate || null } } : {}),
    });
  };

  const outcomes = outcomeButtons(type, direction);
  const busy = log.isPending;

  return (
    <Sheet open={preset !== null} onOpenChange={(open) => !open && onClose()}>
      <SheetContent>
        <div className="grid gap-1">
          <SheetTitle>{sheetTitle(person.name, type, direction)}</SheetTitle>
          <SheetDescription>
            {type === "call" && direction === "out"
              ? "One tap to log it. Change the details below if they're not right."
              : "Change the details below if they're not right."}
          </SheetDescription>
        </div>

        {openFollowUps.length > 0 && (
          <ChipRow label="Did you talk about…">
            {openFollowUps.map((f) => (
              <Chip key={f.id} active={tickedIds.has(f.id)} onClick={() => toggle(f.id)}>
                {f.text}
                {!dueIds.includes(f.id) && (
                  <span className="opacity-70">
                    {" "}
                    · {followUpWhen(f.dueAfter, today).toLowerCase()}
                  </span>
                )}
              </Chip>
            ))}
          </ChipRow>
        )}

        <div className="grid gap-2">
          {outcomes.map((o, i) => (
            <Button
              key={o.outcome}
              size="lg"
              variant={i === 0 ? "default" : "outline"}
              disabled={busy}
              onClick={() => save(o.outcome)}
            >
              {o.label}
            </Button>
          ))}
          {type === "call" && direction === "out" && (
            <p className="text-muted-foreground text-center text-xs">
              "Not now" is for no answer or a bad time. It's noted, so you can try again soon.
            </p>
          )}
        </div>

        <ChipRow label="What happened">
          {(["call", "text", "visit"] as const).map((t) => (
            <Chip key={t} active={type === t} onClick={() => pickType(t)}>
              {TYPE_LABELS[t]}
            </Chip>
          ))}
        </ChipRow>

        {type !== "visit" && (
          <>
            <ChipRow label="How">
              {CHANNELS_FOR[type].map((c) => (
                <Chip key={c} active={channel === c} onClick={() => setChannel(c)}>
                  {CHANNEL_LABELS[c]}
                </Chip>
              ))}
            </ChipRow>
            <ChipRow label="Who got in touch">
              <Chip active={direction === "out"} onClick={() => setDirection("out")}>
                I did
              </Chip>
              <Chip active={direction === "in"} onClick={() => setDirection("in")}>
                They did
              </Chip>
            </ChipRow>
          </>
        )}

        {noting ? (
          <Textarea
            aria-label="Note"
            placeholder="Anything to remember for next time?"
            rows={3}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            autoFocus
          />
        ) : (
          <Button variant="ghost" size="sm" onClick={() => setNoting(true)}>
            Add a note
          </Button>
        )}

        {planningNext ? (
          <div className="grid gap-2">
            <Input
              aria-label="Something to follow up"
              placeholder={`e.g. Ask ${firstName(person.name)} how the move went`}
              maxLength={200}
              value={nextText}
              onChange={(e) => setNextText(e.target.value)}
              autoFocus
            />
            <div className="grid gap-1">
              <label htmlFor="log-follow-up-date" className="text-muted-foreground text-xs">
                From (optional)
              </label>
              <Input
                id="log-follow-up-date"
                type="date"
                min={today}
                value={nextDate}
                onChange={(e) => setNextDate(e.target.value)}
              />
            </div>
          </div>
        ) : (
          <Button variant="ghost" size="sm" onClick={() => setPlanningNext(true)}>
            Something to follow up next time?
          </Button>
        )}

        <Button variant="link" className="text-muted-foreground" onClick={onClose}>
          Don't log this
        </Button>
      </SheetContent>
    </Sheet>
  );
}

function outcomeButtons(
  type: ContactType,
  direction: ContactDirection,
): { outcome: ContactOutcome; label: string }[] {
  if (type === "visit") return [{ outcome: "reached", label: "Save" }];
  if (type === "text") {
    return [{ outcome: "reached", label: direction === "out" ? "Sent" : "Save" }];
  }
  if (direction === "in") {
    return [
      { outcome: "reached", label: "We talked" },
      { outcome: "no_answer", label: "I missed it" },
    ];
  }
  return [
    { outcome: "reached", label: "Yes, we talked" },
    { outcome: "message", label: "Left a message" },
    { outcome: "no_answer", label: "Not now" },
  ];
}

function sheetTitle(name: string, type: ContactType, direction: ContactDirection): string {
  if (type === "visit") return `You saw ${name}`;
  if (type === "text")
    return direction === "out" ? `Did you send it to ${name}?` : `${name} messaged`;
  return direction === "out" ? `Did you get through to ${name}?` : `${name} called`;
}

function loggedMessage(name: string, c: ContactCreate, retryOn: string | null): string {
  if (c.outcome === "no_answer") {
    if (c.direction === "in") return `Noted that you missed ${name}'s call.`;
    if (retryOn) {
      const day = new Intl.DateTimeFormat("en-GB", { weekday: "long", timeZone: "UTC" }).format(
        new Date(`${retryOn}T00:00:00Z`),
      );
      return `No answer this time. ${name} is back in your plan for ${day}.`;
    }
    return `No answer this time. ${name} will come up again in a day or two.`;
  }
  if (c.outcome === "message") return `Logged your message for ${name}.`;
  if (c.type === "visit") return `Lovely. Logged seeing ${name}.`;
  if (c.type === "text") return `Logged your message with ${name}.`;
  return `Lovely. Logged your call with ${name}.`;
}

function ChipRow({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <fieldset className="grid gap-1.5">
      <legend className="text-muted-foreground mb-1.5 text-xs">{label}</legend>
      <div className="flex flex-wrap gap-1.5">{children}</div>
    </fieldset>
  );
}
