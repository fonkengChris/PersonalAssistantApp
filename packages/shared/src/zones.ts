/**
 * Wall-clock time in IANA time zones, done with Intl (no date library). Instants are JS Dates
 * (UTC, rule 1); local dates are ISO `YYYY-MM-DD`, local times "HH:MM".
 */
import { addDays, type IsoDate, isoDate, parseIsoDate } from "./dates";

const MINUTE_MS = 60_000;

const formatters = new Map<string, Intl.DateTimeFormat>();
function partsFormatter(timeZone: string) {
  let f = formatters.get(timeZone);
  if (!f) {
    f = new Intl.DateTimeFormat("en-US", {
      timeZone,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
    formatters.set(timeZone, f);
  }
  return f;
}

/** The local calendar date and time of an instant in a time zone. */
export function zonedParts(at: Date, timeZone: string) {
  const parts = partsFormatter(timeZone).formatToParts(at);
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? 0);
  return {
    year: get("year"),
    month: get("month"),
    day: get("day"),
    hour: get("hour"),
    minute: get("minute"),
    second: get("second"),
  };
}

/** How far ahead of UTC a time zone is at an instant, in milliseconds (BST: +3 600 000). */
export function zoneOffsetMs(at: Date, timeZone: string): number {
  const p = zonedParts(at, timeZone);
  const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  return asUtc - (at.getTime() - (at.getTime() % 1000));
}

/** `{ date: "2026-03-29", time: "09:00" }` for an instant in a time zone. */
export function toLocal(at: Date, timeZone: string): { date: IsoDate; time: string } {
  const p = zonedParts(at, timeZone);
  const pad = (n: number) => String(n).padStart(2, "0");
  return { date: isoDate(p.year, p.month, p.day), time: `${pad(p.hour)}:${pad(p.minute)}` };
}

/**
 * The instant a local date and time ("HH:MM") happens in a time zone. Around clock changes:
 * a time that happens twice (clocks go back) gives the first one; a time that doesn't exist
 * (clocks go forward) is moved forward by the gap, so 01:30 on the UK's spring-forward
 * Sunday is 02:30 BST.
 */
export function fromLocal(date: IsoDate, time: string, timeZone: string): Date {
  // The planner asks the same questions many times over; Intl formatting isn't cheap.
  const key = `${date}|${time}|${timeZone}`;
  const hit = fromLocalCache.get(key);
  if (hit !== undefined) return new Date(hit);
  const at = computeFromLocal(date, time, timeZone);
  if (fromLocalCache.size >= 20_000) fromLocalCache.clear();
  fromLocalCache.set(key, at.getTime());
  return at;
}

const fromLocalCache = new Map<string, number>();

function computeFromLocal(date: IsoDate, time: string, timeZone: string): Date {
  const { year, month, day } = parseIsoDate(date);
  const [hh = 0, mm = 0] = time.split(":").map(Number);
  const local = Date.UTC(year, month - 1, day, hh, mm);
  const wanted = `${date} ${time.slice(0, 5)}`;
  // The offset just before and just after any change near this time (changes are > 12 h apart).
  const offsets = [
    zoneOffsetMs(new Date(local - 12 * 3_600_000), timeZone),
    zoneOffsetMs(new Date(local + 12 * 3_600_000), timeZone),
  ];
  const fits = offsets
    .map((o) => new Date(local - o))
    .filter((d) => {
      const l = toLocal(d, timeZone);
      return `${l.date} ${l.time}` === wanted;
    })
    .sort((a, b) => a.getTime() - b.getTime());
  return fits[0] ?? new Date(local - (offsets[0] ?? 0));
}

export type Interval = { start: Date; end: Date };

export const minutesOf = (i: Interval) => (i.end.getTime() - i.start.getTime()) / MINUTE_MS;

/** The overlap of two intervals, or null if they don't meet. */
export function intersect(a: Interval, b: Interval): Interval | null {
  const start = Math.max(a.start.getTime(), b.start.getTime());
  const end = Math.min(a.end.getTime(), b.end.getTime());
  return end > start ? { start: new Date(start), end: new Date(end) } : null;
}

/**
 * The parts of `window` that fall within daily local hours [`from`, `to`) in a time zone
 * (`from` before `to`, as people's acceptable hours are). Clock changes are handled day by day.
 */
export function withinDailyHours(
  window: Interval,
  from: string,
  to: string,
  timeZone: string,
): Interval[] {
  const first = addDays(toLocal(window.start, timeZone).date, -1);
  const last = addDays(toLocal(window.end, timeZone).date, 1);
  const out: Interval[] = [];
  for (let d = first; d <= last; d = addDays(d, 1)) {
    const hours = { start: fromLocal(d, from, timeZone), end: fromLocal(d, to, timeZone) };
    const meet = intersect(window, hours);
    if (meet) out.push(meet);
  }
  return out;
}
