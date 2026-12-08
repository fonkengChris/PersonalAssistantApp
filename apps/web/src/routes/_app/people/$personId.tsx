import { DEFAULTS, formatPhone, localToday, type PersonCreate } from "@pa/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { ChevronLeft } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { ContactHistory } from "@/components/contact-history";
import { ContactActions } from "@/components/contact-log";
import { FollowUpsCard } from "@/components/follow-ups";
import { EmptyState, Page } from "@/components/page";
import { PersonForm } from "@/components/person-form";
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
import { Card, CardContent } from "@/components/ui/card";
import { api, unwrap } from "@/lib/api";
import { describeDayMonth, describeRhythm, formatDay, formatInstant, timeIn } from "@/lib/format";
import { circlesQuery, meQuery, personQuery } from "@/lib/queries";

export const Route = createFileRoute("/_app/people/$personId")({ component: PersonScreen });

const DAY_MS = 86_400_000;

function PersonScreen() {
  const { personId } = Route.useParams();
  const person = useQuery(personQuery(personId));
  const circles = useQuery(circlesQuery);
  const me = useQuery(meQuery);
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [editing, setEditing] = useState(false);

  const update = useMutation({
    mutationFn: async (patch: PersonCreate) =>
      unwrap(await api.people[":id"].$patch({ param: { id: personId }, json: patch })),
    onSuccess: async () => {
      setEditing(false);
      await queryClient.invalidateQueries({ queryKey: ["people"] });
      toast.success("Saved.");
    },
    onError: (err) => toast.error(err.message),
  });

  const remove = useMutation({
    mutationFn: async () => unwrap(await api.people[":id"].$delete({ param: { id: personId } })),
    onSuccess: async () => {
      queryClient.removeQueries({ queryKey: personQuery(personId).queryKey });
      await queryClient.invalidateQueries({ queryKey: ["people"] });
      toast.success("Removed.");
      await navigate({ to: "/people" });
    },
    onError: (err) => toast.error(err.message),
  });

  const back = (
    <Link to="/people" className="text-muted-foreground inline-flex items-center gap-1 text-sm">
      <ChevronLeft className="size-4" aria-hidden /> People
    </Link>
  );

  if (person.isPending) {
    return (
      <Page title="Person">
        {back}
        <p className="text-muted-foreground text-sm">Loading…</p>
      </Page>
    );
  }
  if (person.isError) {
    return (
      <Page title="Person">
        {back}
        <EmptyState>
          {person.error.message === "Person not found."
            ? "This person isn't here any more."
            : "Couldn't load this person. Please try again."}
        </EmptyState>
      </Page>
    );
  }

  const p = person.data;
  const userTz = me.data?.settings?.timeZone ?? DEFAULTS.timeZone;
  const circle = circles.data?.find((c) => c.id === p.circleId);

  if (editing && circles.data) {
    return (
      <Page title={`Edit ${p.name}`}>
        <Button
          variant="link"
          className="justify-self-start px-0"
          onClick={() => setEditing(false)}
        >
          <ChevronLeft aria-hidden /> Cancel
        </Button>
        <PersonForm
          circles={circles.data}
          initial={p}
          userTimeZone={userTz}
          submitLabel="Save changes"
          busy={update.isPending}
          onSubmit={(patch) => update.mutate(patch)}
        />
      </Page>
    );
  }

  const now = new Date();
  const today = localToday(now, userTz);
  const dueOn = localToday(
    new Date(new Date(p.clockStartedAt).getTime() + p.rhythmDays * DAY_MS),
    userTz,
  );

  return (
    <Page title={p.name}>
      {back}

      <ContactActions person={p} />

      <Card>
        <CardContent>
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
            <dt className="text-muted-foreground">Circle</dt>
            <dd>{circle?.name ?? "—"}</dd>
            <dt className="text-muted-foreground">Rhythm</dt>
            <dd>
              {describeRhythm(p.rhythmDays)}, usually{" "}
              {p.mode === "call" ? `a call (about ${p.expectedCallMinutes} min)` : "a message"}
            </dd>
            <dt className="text-muted-foreground">Next around</dt>
            <dd>{dueOn <= today ? "Now would be lovely" : formatDay(dueOn, today)}</dd>
            <dt className="text-muted-foreground">Last spoke</dt>
            <dd>{p.lastContactAt ? formatInstant(p.lastContactAt) : "Not logged yet"}</dd>
            <dt className="text-muted-foreground">Phone</dt>
            <dd>{p.phoneE164 ? formatPhone(p.phoneE164) : "—"}</dd>
            <dt className="text-muted-foreground">WhatsApp</dt>
            <dd>
              {p.whatsappE164 === null
                ? "—"
                : p.whatsappE164 === p.phoneE164
                  ? "Same number"
                  : formatPhone(p.whatsappE164)}
            </dd>
            <dt className="text-muted-foreground">Their time</dt>
            <dd>
              {timeIn(p.timeZone, now)}
              {p.timeZone !== userTz && (
                <span className="text-muted-foreground"> · {p.timeZone}</span>
              )}
            </dd>
            <dt className="text-muted-foreground">Good hours</dt>
            <dd>
              {p.acceptableStart.slice(0, 5)} to {p.acceptableEnd.slice(0, 5)}, their time
            </dd>
            {p.birthMonth && p.birthDay && (
              <>
                <dt className="text-muted-foreground">Birthday</dt>
                <dd>{describeDayMonth(p.birthMonth, p.birthDay, p.birthYear)}</dd>
              </>
            )}
            {p.anniversaryMonth && p.anniversaryDay && (
              <>
                <dt className="text-muted-foreground">Anniversary</dt>
                <dd>{describeDayMonth(p.anniversaryMonth, p.anniversaryDay)}</dd>
              </>
            )}
          </dl>
          {p.notes && <p className="mt-4 text-sm whitespace-pre-line">{p.notes}</p>}
        </CardContent>
      </Card>

      <FollowUpsCard personId={p.id} name={p.name} userTimeZone={userTz} />

      <ContactHistory personId={p.id} name={p.name} />

      <div className="grid gap-2">
        <Button variant="outline" onClick={() => setEditing(true)} disabled={!circles.data}>
          Edit
        </Button>
        <AlertDialog>
          <AlertDialogTrigger asChild>
            <Button variant="ghost">Remove</Button>
          </AlertDialogTrigger>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>Remove {p.name}?</AlertDialogTitle>
              <AlertDialogDescription>
                Their notes and contact history go too. This can't be undone.
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>Keep them</AlertDialogCancel>
              <AlertDialogAction variant="destructive" onClick={() => remove.mutate()}>
                Remove
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </div>
    </Page>
  );
}
