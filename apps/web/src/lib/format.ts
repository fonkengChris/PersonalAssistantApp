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

/** "Monthly on the 25th", "Every 6 months on the 5th", "Once a year on 9 Mar". */
export function describeSchedule(b: {
  frequency: string;
  intervalMonths: number | null;
  collectionDay: number;
  startsOn: string;
}): string {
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
