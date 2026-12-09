/** Contact modes a person (or a slot) can be planned for. */
export const CONTACT_MODES = ["call", "text"] as const;
export type ContactMode = (typeof CONTACT_MODES)[number];

/** Default circles created for every new user. Rhythms and weights are adjustable later. */
export const DEFAULT_CIRCLES = [
  { name: "Inner", defaultRhythmDays: 7, defaultMode: "call", closenessWeight: 1.5 },
  { name: "Close", defaultRhythmDays: 14, defaultMode: "call", closenessWeight: 1.25 },
  { name: "Wider", defaultRhythmDays: 90, defaultMode: "call", closenessWeight: 1.0 },
  { name: "Keep in touch", defaultRhythmDays: 90, defaultMode: "text", closenessWeight: 0.8 },
] as const satisfies ReadonlyArray<{
  name: string;
  defaultRhythmDays: number;
  defaultMode: ContactMode;
  closenessWeight: number;
}>;

/** How a payday is worked out. v1 supports a fixed day of the month. */
export type PaydayRule = {
  kind: "fixed_day";
  /** Day of the month, 1-31. Days past the month's end fall on its last day. */
  day: number;
  /** Where pay lands when the day is a weekend or UK bank holiday. */
  adjust: "previous_working_day" | "next_working_day";
};

export const DEFAULT_PAYDAY_RULE: PaydayRule = {
  kind: "fixed_day",
  day: 28,
  adjust: "previous_working_day",
};

export const DEFAULTS = {
  timeZone: "Europe/London",
  currency: "GBP",
  /** Share of elapsed time a text removes from a call-mode person's clock. */
  textResetPercent: 40,
  weeklyTargetMinutes: 240,
  billWarningDays: 3,
  /** Minutes before a to-do that its reminder goes out. */
  todoRemindBeforeMin: 15,
  acceptableHours: { start: "09:00", end: "21:00" },
  expectedCallMinutes: 15,
  /** Country assumed for phone numbers typed without a country code. */
  phoneCountry: "GB",
} as const;
