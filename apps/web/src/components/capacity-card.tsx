import { type Capacity, formatMinutes } from "@pa/shared";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { capacityQuery } from "@/lib/queries";

const hours = (m: number) => formatMinutes(m);

/** "Your rhythms need about X a week; you've given Y", with gentle fixes when it doesn't fit. */
export function CapacityCard() {
  const cap = useQuery(capacityQuery);

  return (
    <Card id="capacity" className="scroll-mt-4">
      <CardHeader>
        <CardTitle>Does it all fit?</CardTitle>
        <CardDescription>
          The time everyone's rhythms need each week, against the time you've given.
        </CardDescription>
      </CardHeader>
      <CardContent className="grid gap-4">
        {cap.isPending ? (
          <p className="text-muted-foreground text-sm">Working it out…</p>
        ) : cap.isError ? (
          <p className="text-destructive text-sm">Couldn't work it out just now.</p>
        ) : (
          <CapacityBody cap={cap.data} />
        )}
      </CardContent>
    </Card>
  );
}

function CapacityBody({ cap }: { cap: Capacity }) {
  const { requiredMinutes: need, availableMinutes: given } = cap;
  if (need === 0) {
    return (
      <p className="text-muted-foreground text-sm">
        Add some people and this will show what their rhythms need.
      </p>
    );
  }
  const scale = Math.max(need, given, 1);
  const callsShort = cap.requiredCallMinutes - cap.availableCallMinutes;

  return (
    <>
      <div className="grid gap-2">
        <p>
          Your rhythms need about <strong>{hours(need)}</strong> a week. You've given{" "}
          <strong>{given === 0 ? "no time yet" : hours(given)}</strong>.
        </p>
        <Bar label="Needed" minutes={need} scale={scale} className="bg-primary" />
        <Bar label="Given" minutes={given} scale={scale} className="bg-primary/40" />
        {Math.abs(given - cap.targetMinutes) >= 15 && (
          <p className="text-muted-foreground text-xs">
            Your aim is about {hours(cap.targetMinutes)} a week.
          </p>
        )}
      </div>

      {cap.fits ? (
        <p className="text-sm">
          That fits
          {given - need >= 10
            ? `, with about ${hours(given - need)} to spare for bonus catch-ups.`
            : ", just about."}
        </p>
      ) : given === 0 ? (
        <p className="text-sm">
          Add the times in your week you could call or message people, above.
        </p>
      ) : (
        <div className="grid gap-2 text-sm">
          <p>
            That's about {hours(cap.shortMinutes)} short
            {callsShort > 0 && callsShort >= need - given ? ", mostly in time for calls" : ""}. A
            few ideas, any of which helps:
          </p>
          <ul className="grid list-disc gap-1 pl-5">
            {cap.suggestions.map((s) => (
              <li key={s.text}>
                {s.text}{" "}
                <span className="text-muted-foreground">
                  (
                  {s.kind === "add_time"
                    ? "closes the gap"
                    : `saves about ${hours(s.minutes)} a week`}
                  )
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {cap.hardToReach.length > 0 && (
        <div className="grid gap-2 text-sm">
          <p className="font-medium">Hard to reach in your slots</p>
          <ul className="grid gap-1.5">
            {cap.hardToReach.map((h) => (
              <li key={h.personId}>
                <Link
                  to="/people/$personId"
                  params={{ personId: h.personId }}
                  className="underline"
                >
                  {h.name}
                </Link>
                {h.reach === "never"
                  ? ": their good hours don't meet any of your slots"
                  : ": your slots only meet their hours briefly, so they'll get messages instead of calls"}
                <span className="text-muted-foreground">
                  {" "}
                  (they're free {h.theirHoursInYourTime}).
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </>
  );
}

function Bar({
  label,
  minutes,
  scale,
  className,
}: {
  label: string;
  minutes: number;
  scale: number;
  className: string;
}) {
  return (
    <div className="grid grid-cols-[4rem_1fr] items-center gap-2 text-xs">
      <span className="text-muted-foreground">{label}</span>
      <div
        className="bg-muted h-2 overflow-hidden rounded-full"
        role="img"
        aria-label={`${label}: ${hours(minutes)}`}
      >
        <div
          className={`h-full rounded-full ${className}`}
          style={{ width: `${(minutes / scale) * 100}%` }}
        />
      </div>
    </div>
  );
}

/** One line for the People screen: needs vs given, with a nudge to Settings when short. */
export function CapacityNote() {
  const cap = useQuery(capacityQuery);
  if (!cap.data || cap.data.requiredMinutes === 0) return null;
  const { requiredMinutes: need, availableMinutes: given, fits } = cap.data;
  return (
    <p className="text-muted-foreground text-sm">
      Rhythms need about {hours(need)} a week; you've given{" "}
      {given === 0 ? "no time yet" : hours(given)}.{" "}
      {!fits && (
        <Link to="/settings" hash="capacity" className="text-foreground underline">
          {given === 0 ? "Add your weekly time" : "See ideas"}
        </Link>
      )}
    </p>
  );
}
