import { zodResolver } from "@hookform/resolvers/zod";
import {
  CONTACT_MODES,
  isAbroadNumber,
  isTimeZone,
  normalisePhone,
  type PersonCreate,
  personProblem,
  phoneCountry,
} from "@pa/shared";
import { useEffect, useMemo, useRef } from "react";
import { Controller, useForm } from "react-hook-form";
import { z } from "zod";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { countryName, describeRhythm, MONTH_NAMES, timeIn } from "@/lib/format";

type Circle = { id: string; name: string; defaultRhythmDays: number; defaultMode: "call" | "text" };

/** The person as stored, for editing. */
export type PersonInitial = {
  name: string;
  circleId: string;
  phoneE164: string | null;
  whatsappE164: string | null;
  rhythmDays: number;
  mode: "call" | "text";
  expectedCallMinutes: number;
  timeZone: string;
  acceptableStart: string;
  acceptableEnd: string;
  birthMonth: number | null;
  birthDay: number | null;
  birthYear: number | null;
  anniversaryMonth: number | null;
  anniversaryDay: number | null;
  notes: string | null;
};

const phoneOk = (s: string) => s.trim() === "" || normalisePhone(s) !== null;
const NONE = "none";
const optionalInt = (min: number, max: number, message: string) =>
  z
    .string()
    .refine((s) => s.trim() === "" || (/^\d+$/.test(s.trim()) && +s >= min && +s <= max), message);

/** What the form holds: text as typed, turned into the API's shape on submit. */
const FormSchema = z
  .object({
    name: z.string().trim().min(1, "What do you call them?").max(80),
    circleId: z.string().min(1, "Which circle are they in?"),
    phone: z.string().refine(phoneOk, "That doesn't look like a phone number"),
    sameWhatsapp: z.boolean(),
    whatsapp: z.string().refine(phoneOk, "That doesn't look like a phone number"),
    rhythmDays: z
      .string()
      .regex(/^\d{1,3}$/, "A number of days")
      .refine((s) => +s >= 1, "At least 1 day"),
    mode: z.enum(CONTACT_MODES),
    expectedCallMinutes: z
      .string()
      .regex(/^\d{1,3}$/, "A number of minutes")
      .refine((s) => +s >= 1 && +s <= 240, "Between 1 and 240 minutes"),
    timeZone: z.string().refine(isTimeZone, "Pick a time zone from the list, like Africa/Accra"),
    acceptableStart: z.string().regex(/^\d{2}:\d{2}$/, "Pick a time"),
    acceptableEnd: z.string().regex(/^\d{2}:\d{2}$/, "Pick a time"),
    birthMonth: z.string(),
    birthDay: optionalInt(1, 31, "A day from 1 to 31"),
    birthYear: optionalInt(1900, 2100, "A year like 1958, or leave it empty"),
    anniversaryMonth: z.string(),
    anniversaryDay: optionalInt(1, 31, "A day from 1 to 31"),
    notes: z.string().max(2000),
  })
  .superRefine((v, ctx) => {
    const problem = personProblem(toDates(v));
    if (!problem) return;
    const path = /hours/.test(problem)
      ? "acceptableEnd"
      : /anniversary/i.test(problem)
        ? "anniversaryDay"
        : "birthDay";
    ctx.addIssue({ code: "custom", path: [path], message: problem });
  });

type FormValues = z.infer<typeof FormSchema>;

const intOrNull = (s: string) => (s.trim() === "" ? null : Number(s));
const monthOrNull = (s: string) => (s === NONE || s === "" ? null : Number(s));

function toDates(v: FormValues) {
  return {
    acceptableStart: v.acceptableStart,
    acceptableEnd: v.acceptableEnd,
    birthMonth: monthOrNull(v.birthMonth),
    birthDay: intOrNull(v.birthDay),
    birthYear: intOrNull(v.birthYear),
    anniversaryMonth: monthOrNull(v.anniversaryMonth),
    anniversaryDay: intOrNull(v.anniversaryDay),
  };
}

export function PersonForm({
  circles,
  initial,
  defaultCircleId,
  userTimeZone,
  submitLabel,
  busy,
  onSubmit,
}: {
  circles: Circle[];
  initial?: PersonInitial;
  defaultCircleId?: string;
  userTimeZone: string;
  submitLabel: string;
  busy?: boolean;
  onSubmit: (person: PersonCreate) => void;
}) {
  const firstCircle = circles.find((c) => c.id === defaultCircleId) ?? circles[0];
  const {
    register,
    control,
    handleSubmit,
    watch,
    setValue,
    getFieldState,
    formState: { errors },
  } = useForm<FormValues>({
    resolver: zodResolver(FormSchema),
    defaultValues: initial
      ? {
          name: initial.name,
          circleId: initial.circleId,
          phone: initial.phoneE164 ?? "",
          sameWhatsapp: initial.whatsappE164 !== null && initial.whatsappE164 === initial.phoneE164,
          whatsapp: initial.whatsappE164 ?? "",
          rhythmDays: String(initial.rhythmDays),
          mode: initial.mode,
          expectedCallMinutes: String(initial.expectedCallMinutes),
          timeZone: initial.timeZone,
          acceptableStart: initial.acceptableStart.slice(0, 5),
          acceptableEnd: initial.acceptableEnd.slice(0, 5),
          birthMonth: initial.birthMonth ? String(initial.birthMonth) : NONE,
          birthDay: initial.birthDay ? String(initial.birthDay) : "",
          birthYear: initial.birthYear ? String(initial.birthYear) : "",
          anniversaryMonth: initial.anniversaryMonth ? String(initial.anniversaryMonth) : NONE,
          anniversaryDay: initial.anniversaryDay ? String(initial.anniversaryDay) : "",
          notes: initial.notes ?? "",
        }
      : {
          name: "",
          circleId: firstCircle?.id ?? "",
          phone: "",
          sameWhatsapp: true,
          whatsapp: "",
          rhythmDays: String(firstCircle?.defaultRhythmDays ?? 14),
          mode: firstCircle?.defaultMode ?? "call",
          expectedCallMinutes: "15",
          timeZone: userTimeZone,
          acceptableStart: "09:00",
          acceptableEnd: "21:00",
          birthMonth: NONE,
          birthDay: "",
          birthYear: "",
          anniversaryMonth: NONE,
          anniversaryDay: "",
          notes: "",
        },
  });

  const circleId = watch("circleId");
  const phone = watch("phone");
  const sameWhatsapp = watch("sameWhatsapp");
  const timeZone = watch("timeZone");
  const mode = watch("mode");
  const rhythmDays = Number(watch("rhythmDays"));

  // Rhythm and mode follow a newly chosen circle, unless they've been changed by hand.
  const lastCircleId = useRef(circleId);
  useEffect(() => {
    if (lastCircleId.current === circleId) return;
    lastCircleId.current = circleId;
    const circle = circles.find((c) => c.id === circleId);
    if (!circle) return;
    if (!getFieldState("rhythmDays").isDirty) {
      setValue("rhythmDays", String(circle.defaultRhythmDays));
    }
    if (!getFieldState("mode").isDirty) setValue("mode", circle.defaultMode);
  }, [circleId, circles, getFieldState, setValue]);

  const timeZones = useMemo(() => Intl.supportedValuesOf("timeZone"), []);

  // Someone with a number from abroad but still on your time: worth a gentle nudge.
  const e164 = normalisePhone(phone);
  const abroadCountry =
    e164 && isAbroadNumber(e164) && timeZone === userTimeZone ? phoneCountry(e164) : null;
  const theirTime = isTimeZone(timeZone) && timeZone !== userTimeZone ? timeIn(timeZone) : null;

  const submit = handleSubmit((v) => {
    const phoneE164 = normalisePhone(v.phone);
    onSubmit({
      name: v.name,
      circleId: v.circleId,
      phone: phoneE164,
      whatsapp: v.sameWhatsapp ? phoneE164 : normalisePhone(v.whatsapp),
      rhythmDays: Number(v.rhythmDays),
      mode: v.mode,
      expectedCallMinutes: Number(v.expectedCallMinutes),
      timeZone: v.timeZone,
      notes: v.notes.trim() || null,
      ...toDates(v),
    });
  });

  return (
    <form onSubmit={submit} className="grid gap-4" noValidate>
      <Field id="name" label="Name" error={errors.name?.message}>
        <Input id="name" placeholder="e.g. Auntie Ama" autoComplete="off" {...register("name")} />
      </Field>

      <Field id="circleId" label="Circle" error={errors.circleId?.message}>
        <Controller
          control={control}
          name="circleId"
          render={({ field }) => (
            <Select value={field.value} onValueChange={field.onChange}>
              <SelectTrigger id="circleId" className="w-full">
                <SelectValue placeholder="Choose a circle" />
              </SelectTrigger>
              <SelectContent>
                {circles.map((c) => (
                  <SelectItem key={c.id} value={c.id}>
                    {c.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
        />
      </Field>

      <Field
        id="phone"
        label="Phone (optional)"
        hint="UK numbers can be typed as usual. For other countries, start with + and the country code."
        error={errors.phone?.message}
      >
        <Input
          id="phone"
          type="tel"
          autoComplete="off"
          placeholder="07700 900123"
          {...register("phone")}
        />
      </Field>

      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" className="size-4 accent-current" {...register("sameWhatsapp")} />
        Same number on WhatsApp
      </label>
      {!sameWhatsapp && (
        <Field
          id="whatsapp"
          label="WhatsApp number (optional)"
          hint="Leave empty if they're not on WhatsApp."
          error={errors.whatsapp?.message}
        >
          <Input id="whatsapp" type="tel" autoComplete="off" {...register("whatsapp")} />
        </Field>
      )}

      <div className="grid grid-cols-2 gap-3">
        <Field
          id="rhythmDays"
          label="In touch every (days)"
          hint={rhythmDays >= 1 ? describeRhythm(rhythmDays) : undefined}
          error={errors.rhythmDays?.message}
        >
          <Input id="rhythmDays" inputMode="numeric" {...register("rhythmDays")} />
        </Field>
        <Field id="mode" label="Usually by" error={errors.mode?.message}>
          <Controller
            control={control}
            name="mode"
            render={({ field }) => (
              <Select value={field.value} onValueChange={field.onChange}>
                <SelectTrigger id="mode" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="call">A call</SelectItem>
                  <SelectItem value="text">A message</SelectItem>
                </SelectContent>
              </Select>
            )}
          />
        </Field>
      </div>

      {mode === "call" && (
        <Field
          id="expectedCallMinutes"
          label="A call usually takes (minutes)"
          error={errors.expectedCallMinutes?.message}
        >
          <Input
            id="expectedCallMinutes"
            inputMode="numeric"
            className="w-24"
            {...register("expectedCallMinutes")}
          />
        </Field>
      )}

      <Field
        id="timeZone"
        label="Where they live (time zone)"
        hint={
          abroadCountry
            ? `Their number is from ${countryName(abroadCountry)}. If they live there, set their time zone so you call at a good hour.`
            : theirTime
              ? `It's ${theirTime} there now.`
              : "Start typing a city, like Accra or Toronto."
        }
        error={errors.timeZone?.message}
      >
        <Input
          id="timeZone"
          list="time-zones"
          autoComplete="off"
          spellCheck={false}
          {...register("timeZone")}
        />
        <datalist id="time-zones">
          {timeZones.map((tz) => (
            <option key={tz} value={tz} />
          ))}
        </datalist>
      </Field>

      <fieldset className="grid gap-2">
        <legend className="mb-2 text-sm font-medium">Good hours to reach them (their time)</legend>
        <div className="flex items-center gap-2">
          <Input aria-label="From" type="time" className="w-32" {...register("acceptableStart")} />
          <span className="text-muted-foreground text-sm">to</span>
          <Input aria-label="Until" type="time" className="w-32" {...register("acceptableEnd")} />
        </div>
        {errors.acceptableEnd?.message && (
          <p role="alert" className="text-destructive text-sm">
            {errors.acceptableEnd.message}
          </p>
        )}
      </fieldset>

      <DayMonth
        legend="Birthday (optional)"
        control={control}
        monthName="birthMonth"
        dayField={register("birthDay")}
        yearField={register("birthYear")}
        error={errors.birthDay?.message ?? errors.birthYear?.message}
      />

      <DayMonth
        legend="Anniversary (optional)"
        control={control}
        monthName="anniversaryMonth"
        dayField={register("anniversaryDay")}
        error={errors.anniversaryDay?.message}
      />

      <Field
        id="notes"
        label="Notes (optional)"
        hint="Kids' names, what they're up to, things to ask about."
        error={errors.notes?.message}
      >
        <Textarea id="notes" rows={3} {...register("notes")} />
      </Field>

      <Button type="submit" size="lg" disabled={busy}>
        {submitLabel}
      </Button>
    </form>
  );
}

function DayMonth({
  legend,
  control,
  monthName,
  dayField,
  yearField,
  error,
}: {
  legend: string;
  control: ReturnType<typeof useForm<FormValues>>["control"];
  monthName: "birthMonth" | "anniversaryMonth";
  dayField: ReturnType<ReturnType<typeof useForm<FormValues>>["register"]>;
  yearField?: ReturnType<ReturnType<typeof useForm<FormValues>>["register"]>;
  error?: string;
}) {
  return (
    <fieldset className="grid gap-2">
      <legend className="mb-2 text-sm font-medium">{legend}</legend>
      <div className="flex gap-2">
        <Input
          aria-label="Day"
          inputMode="numeric"
          placeholder="Day"
          className="w-20"
          {...dayField}
        />
        <Controller
          control={control}
          name={monthName}
          render={({ field }) => (
            <Select value={field.value} onValueChange={field.onChange}>
              <SelectTrigger aria-label="Month" className="flex-1">
                <SelectValue placeholder="Month" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={NONE}>No date</SelectItem>
                {MONTH_NAMES.map((m, i) => (
                  <SelectItem key={m} value={String(i + 1)}>
                    {m}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
        />
        {yearField && (
          <Input
            aria-label="Year (optional)"
            inputMode="numeric"
            placeholder="Year"
            className="w-24"
            {...yearField}
          />
        )}
      </div>
      {error && (
        <p role="alert" className="text-destructive text-sm">
          {error}
        </p>
      )}
    </fieldset>
  );
}

function Field({
  id,
  label,
  hint,
  error,
  children,
}: {
  id: string;
  label: string;
  hint?: string;
  error?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="grid gap-2">
      <Label htmlFor={id}>{label}</Label>
      {children}
      {error ? (
        <p role="alert" className="text-destructive text-sm">
          {error}
        </p>
      ) : (
        hint && <p className="text-muted-foreground text-sm">{hint}</p>
      )}
    </div>
  );
}
