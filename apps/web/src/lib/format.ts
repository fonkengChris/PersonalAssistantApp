import { daysBetween, type IsoDate } from "@pa/shared";

const dayFormat = new Intl.DateTimeFormat("en-GB", {
  weekday: "short",
  day: "numeric",
  month: "short",
  timeZone: "UTC",
});
const dayYearFormat = new Intl.DateTimeFormat("en-GB", {
  weekday: "short",
  day: "numeric",
  month: "short",
  year: "numeric",
  timeZone: "UTC",
});

/** "Today", "Tomorrow", "Tue 29 Dec", or with the year when it isn't this year. */
export function formatDay(date: IsoDate, today: IsoDate): string {
  const diff = daysBetween(today, date);
  if (diff === 0) return "Today";
  if (diff === 1) return "Tomorrow";
  const d = new Date(`${date}T00:00:00Z`);
  return (date.slice(0, 4) === today.slice(0, 4) ? dayFormat : dayYearFormat).format(d);
}

/** "29 Dec 2026", for history lists. */
export function formatInstant(at: string | Date): string {
  return new Intl.DateTimeFormat("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
  }).format(new Date(at));
}

const ordinal = (n: number) => {
  const s = n % 100 >= 11 && n % 100 <= 13 ? "th" : ({ 1: "st", 2: "nd", 3: "rd" }[n % 10] ?? "th");
  return `${n}${s}`;
};

const FREQ: Record<string, string> = {
  monthly: "Monthly",
  quarterly: "Every 3 months",
  annual: "Once a year",
};

/** "Monthly on the 25th", "Every 6 months on the 5th", "Once a year, March 9th", "One-off, 9 March 2027". */
export function describeSchedule(b: {
  frequency: string;
  intervalMonths: number | null;
  collectionDay: number;
  startsOn: string;
}): string {
  if (b.frequency === "once") {
    const date = new Intl.DateTimeFormat("en-GB", {
      day: "numeric",
      month: "long",
      year: "numeric",
      timeZone: "UTC",
    }).format(new Date(`${b.startsOn}T00:00:00Z`));
    return `One-off, ${date}`;
  }
  const day =
    b.collectionDay >= 29
      ? `${ordinal(b.collectionDay)} (or the month's last day)`
      : ordinal(b.collectionDay);
  if (b.frequency === "annual") {
    const month = new Intl.DateTimeFormat("en-GB", { month: "long", timeZone: "UTC" }).format(
      new Date(`${b.startsOn}T00:00:00Z`),
    );
    return `Once a year, ${month} ${day}`;
  }
  const label = b.frequency === "custom" ? `Every ${b.intervalMonths} months` : FREQ[b.frequency];
  return `${label} on the ${day}`;
}

export const METHOD_LABELS: Record<string, string> = {
  direct_debit: "Direct debit",
  standing_order: "Standing order",
  manual: "I pay it myself",
};

/** "Ghana", from an ISO country code. */
export function countryName(code: string): string {
  try {
    return new Intl.DisplayNames(["en-GB"], { type: "region" }).of(code) ?? code;
  } catch {
    return code;
  }
}

/** "14:05" now in a time zone, e.g. for "their time" next to someone abroad. */
export function timeIn(timeZone: string, now = new Date()): string {
  return new Intl.DateTimeFormat("en-GB", {
    timeZone,
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(now);
}

/** "Every 2 weeks", "Every 3 months", "Every 10 days". */
export function describeRhythm(days: number): string {
  if (days === 1) return "Every day";
  if (days === 7) return "Every week";
  if (days % 7 === 0 && days <= 56) return `Every ${days / 7} weeks`;
  if (days === 30 || days === 31) return "Every month";
  if (days % 30 === 0) return `Every ${days / 30} months`;
  if (days === 365) return "Once a year";
  return `Every ${days} days`;
}

const MONTHS = Array.from({ length: 12 }, (_, i) =>
  new Intl.DateTimeFormat("en-GB", { month: "long", timeZone: "UTC" }).format(
    new Date(Date.UTC(2000, i, 1)),
  ),
);
export const MONTH_NAMES: readonly string[] = MONTHS;

/** "29 February", "3 March 1958". */
export function describeDayMonth(month: number, day: number, year?: number | null): string {
  return `${day} ${MONTHS[month - 1] ?? ""}${year ? ` ${year}` : ""}`;
}

/** "Today, 14:05", "Yesterday, 09:30", "Tue 8 Dec, 18:00" (or with the year), in this device's time. */
export function formatWhen(at: string | Date, now = new Date()): string {
  const d = new Date(at);
  const time = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit" }).format(d);
  const dayKey = (x: Date) => `${x.getFullYear()}-${x.getMonth()}-${x.getDate()}`;
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (dayKey(d) === dayKey(now)) return `Today, ${time}`;
  if (dayKey(d) === dayKey(yesterday)) return `Yesterday, ${time}`;
  const day = new Intl.DateTimeFormat("en-GB", {
    weekday: "short",
    day: "numeric",
    month: "short",
    ...(d.getFullYear() === now.getFullYear() ? {} : { year: "numeric" }),
  }).format(d);
  return `${day}, ${time}`;
}
