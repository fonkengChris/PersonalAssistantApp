import {
  type CountryCode,
  getCountryCallingCode,
  parsePhoneNumberFromString,
} from "libphonenumber-js/min";
import { DEFAULTS } from "./defaults";

const DAY_MS = 86_400_000;

/**
 * A phone number as typed or imported ("07700 900123", "+233 24 123 4567") in E.164
 * (`+447700900123`), or null when it isn't a possible number (rule 8). Numbers without a
 * country code are read as `defaultCountry` (UK by default).
 */
export function normalisePhone(
  input: string,
  defaultCountry: string = DEFAULTS.phoneCountry,
): string | null {
  const trimmed = input.trim();
  if (!trimmed) return null;
  // International dialling prefix typed out ("0044...", "00233...") means "+".
  const withPlus = trimmed.replace(/^00(?=[1-9])/, "+");
  const parsed = parsePhoneNumberFromString(withPlus, defaultCountry as CountryCode);
  if (!parsed?.isPossible()) return null;
  return parsed.number;
}

/** The ISO country (e.g. "GH") an E.164 number belongs to, when it can be told. */
export function phoneCountry(e164: string): string | null {
  return parsePhoneNumberFromString(e164)?.country ?? null;
}

/** "+233 24 123 4567": an E.164 number spaced for reading. */
export function formatPhone(e164: string): string {
  return parsePhoneNumberFromString(e164)?.formatInternational() ?? e164;
}

/**
 * Whether an E.164 number has a different country calling code from `home` (UK by default),
 * i.e. it's probably someone living abroad. Guernsey, Jersey and the Isle of Man share +44.
 */
export function isAbroadNumber(e164: string, home: string = DEFAULTS.phoneCountry): boolean {
  const parsed = parsePhoneNumberFromString(e164);
  if (!parsed) return false;
  return parsed.countryCallingCode !== getCountryCallingCode(home as CountryCode);
}

/** Whether `tz` is an IANA time zone this runtime knows, e.g. "Africa/Accra". */
export function isTimeZone(tz: string): boolean {
  if (!tz.includes("/") && tz !== "UTC") return false;
  try {
    new Intl.DateTimeFormat("en-GB", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

/**
 * Staggered start (Stage 9): clock seeds for people being added, so a batch of new people
 * doesn't all fall due on the same day.
 *
 * Everyone with the same rhythm is placed on one line from "due now" (0) to "due in a full
 * rhythm" (1). Each new person goes in the middle of the widest gap left by the people
 * already there (and those placed before them), so due dates spread evenly and the first
 * person lands halfway through their rhythm. Nobody starts overdue.
 *
 * Returns one `clockStartedAt` per entry in `newRhythms`, in the same order.
 */
export function staggeredClockStarts(
  newRhythms: readonly number[],
  existing: readonly { rhythmDays: number; clockStartedAt: Date }[],
  now: Date,
): Date[] {
  // Fraction of the rhythm until each existing person is due, clamped to [0, 1].
  const taken = new Map<number, number[]>();
  for (const p of existing) {
    const dueAt = p.clockStartedAt.getTime() + p.rhythmDays * DAY_MS;
    const f = Math.min(1, Math.max(0, (dueAt - now.getTime()) / (p.rhythmDays * DAY_MS)));
    const list = taken.get(p.rhythmDays) ?? [];
    list.push(f);
    taken.set(p.rhythmDays, list);
  }

  return newRhythms.map((rhythmDays) => {
    const points = taken.get(rhythmDays) ?? [];
    const f = middleOfWidestGap(points);
    points.push(f);
    taken.set(rhythmDays, points);
    // Due in f of a rhythm means (1 - f) of it has already passed.
    return new Date(now.getTime() - (1 - f) * rhythmDays * DAY_MS);
  });
}

/** The midpoint of the widest gap between points on [0, 1], counting both ends as edges. */
function middleOfWidestGap(points: readonly number[]): number {
  const edges = [0, ...points, 1].sort((a, b) => a - b);
  let best = 0.5;
  let widest = -1;
  for (let i = 1; i < edges.length; i++) {
    const lo = edges[i - 1] ?? 0;
    const hi = edges[i] ?? 1;
    if (hi - lo > widest + 1e-9) {
      widest = hi - lo;
      best = (lo + hi) / 2;
    }
  }
  return best;
}
