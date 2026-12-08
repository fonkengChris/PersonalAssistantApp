import { toLocal } from "@pa/shared";
import { useEffect, useState } from "react";

type Who = { name: string; timeZone: string };

/** A day from midnight to midnight: night, dawn, daylight, dusk (marigold), night. */
const DAY_GRADIENT =
  "linear-gradient(90deg, #2e2a5a 0%, #3e3a78 22%, #f3b67a 29%, #fbe6a6 36%, #fbe6a6 62%, var(--marigold) 68%, #8a4e7a 74%, #2e2a5a 80%, #2e2a5a 100%)";
const ROW_PX = 22;
const BAND_PX = 48;
/** Labels are placed in percent of the strip, sized as if it were this narrow (phones). */
const NARROWEST_PX = 340;

type Group = { minutes: number; time: string; names: string[]; you: boolean };
type Placed = Group & { x: number; left: number; width: number; row: number };

/** Re-render each minute, so "now" keeps up. */
function useMinute(live: boolean) {
  const [, tick] = useState(0);
  useEffect(() => {
    if (!live) return;
    const id = setInterval(() => tick((n) => n + 1), 60_000);
    return () => clearInterval(id);
  }, [live]);
}

function groupByLocalTime(people: Who[], you: string, at: Date): Group[] {
  const groups = new Map<string, Group>();
  for (const [name, timeZone, isYou] of [
    ["You", you, true] as const,
    ...people.map((p) => [p.name, p.timeZone, false] as const),
  ]) {
    const time = toLocal(at, timeZone).time;
    const g = groups.get(time);
    if (g) {
      if (!g.names.includes(name)) g.names.push(name);
      g.you ||= isYou;
    } else {
      const [h, m] = time.split(":").map(Number);
      groups.set(time, { minutes: (h ?? 0) * 60 + (m ?? 0), time, names: [name], you: isYou });
    }
  }
  return [...groups.values()];
}

const labelOf = (g: Group) => {
  const names = g.names.length > 2 ? [g.names[0], `${g.names.length - 1} more`] : g.names;
  return `${names.join(" and ")} ${g.time}`;
};

/**
 * Rows, nearest the band first: 0 above, 1 below, 2 further above, 3 further below. Each label
 * takes the first row where it doesn't run into the one before; yours prefers below.
 */
function place(groups: Group[]): Placed[] {
  const ends = [-1, -1, -1, -1];
  return groups
    .sort((a, b) => a.minutes - b.minutes)
    .map((g) => {
      const x = (g.minutes / 1440) * 100;
      const width = ((labelOf(g).length * 7.6 + 8) / NARROWEST_PX) * 100;
      const left = Math.min(Math.max(x - width / 2, 0), 100 - width);
      const order = g.you ? [1, 0, 3, 2] : [0, 1, 2, 3];
      const row = order.find((r) => left > (ends[r] ?? 0) + 1) ?? order[0] ?? 0;
      ends[row] = left + width;
      return { ...g, x, left, width, row };
    });
}

/**
 * Where everyone is in their day: a band from midnight to midnight with a marker for you and for
 * each person in the slot. Shown only when someone is somewhere else.
 */
export function DaylightStrip({
  people,
  userTimeZone,
  at,
}: {
  people: Who[];
  userTimeZone: string;
  /** "now", or the moment to show (the start of an upcoming slot). */
  at: Date | "now";
}) {
  useMinute(at === "now");
  const when = at === "now" ? new Date() : at;
  const groups = groupByLocalTime(people, userTimeZone, when);
  if (groups.length < 2) return null;

  const placed = place(groups);
  const above = Math.max(0, ...placed.filter((p) => p.row % 2 === 0).map((p) => p.row / 2 + 1));
  const below = Math.max(
    0,
    ...placed.filter((p) => p.row % 2 === 1).map((p) => (p.row - 1) / 2 + 1),
  );
  const bandTop = above * ROW_PX + 4;
  const topOf = (row: number) =>
    row % 2 === 0
      ? bandTop - 4 - (row / 2 + 1) * ROW_PX
      : bandTop + BAND_PX + 4 + ((row - 1) / 2) * ROW_PX;
  const summary = placed
    .map((p) => `${p.names.join(" and ")} ${p.time}`)
    .join(", ")
    .replace(/^/, at === "now" ? "Local times now: " : "Local times at the start of the slot: ");

  return (
    <div
      role="img"
      aria-label={summary}
      className="relative"
      style={{ height: bandTop + BAND_PX + 4 + below * ROW_PX }}
    >
      {placed.map((p) => (
        <span
          key={`label-${p.time}`}
          aria-hidden
          className={`absolute text-center text-sm whitespace-nowrap ${p.you && p.names.length === 1 ? "text-muted-foreground" : "font-bold"}`}
          style={{ top: topOf(p.row), left: `${p.left}%`, width: `${p.width}%` }}
        >
          {labelOf(p)}
        </span>
      ))}
      <div
        aria-hidden
        className="absolute inset-x-0 rounded-[14px] ring-1 ring-black/5 dark:ring-white/15"
        style={{ top: bandTop, height: BAND_PX, background: DAY_GRADIENT }}
      >
        {placed.map((p) => {
          // Dark marks on the pale daylight, light ones on the night.
          const daytime = p.minutes >= 7 * 60 && p.minutes < 17 * 60;
          const ink = "#241b35";
          return (
            <span key={`mark-${p.time}`}>
              <span
                className="absolute inset-y-0 w-0.5"
                style={{ left: `calc(${p.x}% - 1px)`, background: daytime ? ink : "#fff" }}
              />
              <span
                className="absolute top-1/2 size-3 -translate-x-1/2 -translate-y-1/2 rounded-full border-2"
                style={{
                  left: `${p.x}%`,
                  background: daytime ? "#fff" : ink,
                  borderColor: daytime ? ink : "#fff",
                }}
              />
            </span>
          );
        })}
      </div>
    </div>
  );
}
