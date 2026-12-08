/**
 * Calendar-date helpers on ISO `YYYY-MM-DD` strings. A collection date is a date, not an
 * instant, so these work in UTC internally and never touch the machine's time zone.
 */

export type IsoDate = string;

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** Splits and validates an ISO date. Throws on anything that isn't a real calendar date. */
export function parseIsoDate(date: IsoDate): { year: number; month: number; day: number } {
  const m = ISO_DATE.exec(date);
  if (!m) throw new Error(`Not an ISO date: ${date}`);
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  if (month < 1 || month > 12 || day < 1 || day > daysInMonth(year, month)) {
    throw new Error(`Not a real date: ${date}`);
  }
  return { year, month, day };
}

export function isIsoDate(date: string): boolean {
  try {
    parseIsoDate(date);
    return true;
  } catch {
    return false;
  }
}

/** Formats year, month (1-12) and day as `YYYY-MM-DD`. */
export function isoDate(year: number, month: number, day: number): IsoDate {
  return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

/** Days in a month (month 1-12). */
export function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

const toUtc = (date: IsoDate) => {
  const { year, month, day } = parseIsoDate(date);
  return new Date(Date.UTC(year, month - 1, day));
};
const fromUtc = (d: Date) => isoDate(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate());

export function addDays(date: IsoDate, days: number): IsoDate {
  const d = toUtc(date);
  d.setUTCDate(d.getUTCDate() + days);
  return fromUtc(d);
}

/**
 * The given day of the month `months` after `date`'s month. Days past the month's end fall on
 * its last day (rule 2): day 31 in February is the 28th or 29th.
 */
export function addMonthsClamped(date: IsoDate, months: number, day?: number): IsoDate {
  const p = parseIsoDate(date);
  const index = p.year * 12 + (p.month - 1) + months;
  const year = Math.floor(index / 12);
  const month = (index % 12) + 1;
  return isoDate(year, month, Math.min(day ?? p.day, daysInMonth(year, month)));
}

/** 1 = Monday ... 7 = Sunday (ISO weekday). */
export function isoWeekday(date: IsoDate): number {
  return ((toUtc(date).getUTCDay() + 6) % 7) + 1;
}

export function isWeekend(date: IsoDate): boolean {
  return isoWeekday(date) >= 6;
}

/** A set (or anything with `has`) of ISO bank-holiday dates. */
export type HolidaySet = { has(date: IsoDate): boolean };

export function isWorkingDay(date: IsoDate, holidays: HolidaySet): boolean {
  return !isWeekend(date) && !holidays.has(date);
}

/** `date` itself if it's a working day, otherwise the next one. */
export function nextWorkingDay(date: IsoDate, holidays: HolidaySet): IsoDate {
  let d = date;
  // Christmas + Boxing Day + a weekend is the longest UK run (4 days); 10 is a safe bound.
  for (let i = 0; i < 10 && !isWorkingDay(d, holidays); i++) d = addDays(d, 1);
  return d;
}

/** `date` itself if it's a working day, otherwise the one before. */
export function previousWorkingDay(date: IsoDate, holidays: HolidaySet): IsoDate {
  let d = date;
  for (let i = 0; i < 10 && !isWorkingDay(d, holidays); i++) d = addDays(d, -1);
  return d;
}

/** Today's date in an IANA time zone, e.g. `localToday(new Date(), "Europe/London")`. */
export function localToday(now: Date, timeZone: string): IsoDate {
  // en-CA formats as YYYY-MM-DD.
  return new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
}

/** Whole days from `a` to `b` (positive when b is later). */
export function daysBetween(a: IsoDate, b: IsoDate): number {
  return Math.round((toUtc(b).getTime() - toUtc(a).getTime()) / 86_400_000);
}

/** The local wall-clock time in an IANA time zone, as "HH:MM" (24-hour). */
export function localTime(now: Date, timeZone: string): string {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone,
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(now);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "00";
  return `${get("hour")}:${get("minute")}`;
}

/**
 * Whether `time` ("HH:MM", seconds ignored) falls in quiet hours from `start` up to `end`.
 * Quiet hours may cross midnight (21:30 to 08:00). Equal start and end means none.
 */
export function isQuietTime(time: string, start: string, end: string): boolean {
  const t = time.slice(0, 5);
  const s = start.slice(0, 5);
  const e = end.slice(0, 5);
  if (s === e) return false;
  return s < e ? t >= s && t < e : t >= s || t < e;
}
