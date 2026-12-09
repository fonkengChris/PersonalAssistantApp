import { daysBetween } from "@pa/shared";

/** "Thu" over "10": a date for the left of a list row. "Today" over the date on the day. */
export function DayTile({ date, today }: { date: string; today: string }) {
  const d = new Date(`${date}T00:00:00Z`);
  const diff = daysBetween(today, date);
  const top =
    diff === 0
      ? "Today"
      : new Intl.DateTimeFormat("en-GB", { weekday: "short", timeZone: "UTC" }).format(d);
  return (
    <span className="bg-muted grid size-12 shrink-0 place-items-center content-center rounded-2xl leading-tight">
      <span className="text-xs">{top}</span>
      <span className="font-heading text-lg font-extrabold">{d.getUTCDate()}</span>
    </span>
  );
}
