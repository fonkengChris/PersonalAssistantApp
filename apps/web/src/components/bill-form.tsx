import { zodResolver } from "@hookform/resolvers/zod";
import {
  BILL_FREQUENCIES,
  BILL_METHODS,
  type BillCreate,
  isIsoDate,
  parsePence,
  penceToInput,
} from "@pa/shared";
import { useEffect } from "react";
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
import { METHOD_LABELS } from "@/lib/format";

const FREQUENCY_LABELS: Record<(typeof BILL_FREQUENCIES)[number], string> = {
  monthly: "Every month",
  quarterly: "Every 3 months",
  annual: "Once a year",
  custom: "Every few months…",
  once: "Just once (a one-off payment)",
};

/** What the form holds: text as typed, converted to the API's shape on submit. */
const FormSchema = z
  .object({
    name: z.string().trim().min(1, "What's this bill called?").max(80),
    accountId: z.string().min(1, "Which account does it leave from?"),
    amount: z.string().refine((s) => parsePence(s) !== null, "Enter an amount like 10.99"),
    frequency: z.enum(BILL_FREQUENCIES),
    intervalMonths: z.string(),
    startsOn: z.string().refine(isIsoDate, "Pick the date it's collected"),
    collectionDay: z.string().regex(/^([1-9]|[12]\d|3[01])$/, "A day from 1 to 31"),
    method: z.enum(BILL_METHODS),
    notes: z.string().max(500),
    renewalOn: z
      .string()
      .refine((s) => s === "" || isIsoDate(s), "Use a real date, or leave it empty"),
    trialEndsOn: z
      .string()
      .refine((s) => s === "" || isIsoDate(s), "Use a real date, or leave it empty"),
  })
  .refine((v) => v.frequency !== "custom" || /^\d{1,3}$/.test(v.intervalMonths), {
    path: ["intervalMonths"],
    message: "How many months between collections?",
  });

type FormValues = z.infer<typeof FormSchema>;

export type BillFormInitial = Partial<BillCreate>;

export function BillForm({
  accounts,
  initial,
  submitLabel,
  busy,
  onSubmit,
}: {
  accounts: { id: string; name: string }[];
  initial?: BillFormInitial;
  submitLabel: string;
  busy?: boolean;
  onSubmit: (bill: BillCreate) => void;
}) {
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
    defaultValues: {
      name: initial?.name ?? "",
      accountId: initial?.accountId ?? (accounts.length === 1 ? (accounts[0]?.id ?? "") : ""),
      amount: initial?.amountPence != null ? penceToInput(initial.amountPence) : "",
      frequency: initial?.frequency ?? "monthly",
      intervalMonths: initial?.intervalMonths ? String(initial.intervalMonths) : "",
      startsOn: initial?.startsOn ?? "",
      collectionDay: initial?.collectionDay ? String(initial.collectionDay) : "",
      method: initial?.method ?? "direct_debit",
      notes: initial?.notes ?? "",
      renewalOn: initial?.renewalOn ?? "",
      trialEndsOn: initial?.trialEndsOn ?? "",
    },
  });

  const frequency = watch("frequency");
  const once = frequency === "once";
  const startsOn = watch("startsOn");
  const collectionDay = Number(watch("collectionDay"));

  // The day of the month follows the date picked, until it's been changed by hand.
  useEffect(() => {
    if (isIsoDate(startsOn) && !getFieldState("collectionDay").isDirty) {
      setValue("collectionDay", String(Number(startsOn.slice(8, 10))));
    }
  }, [startsOn, getFieldState, setValue]);

  const submit = handleSubmit((v) =>
    onSubmit({
      name: v.name,
      accountId: v.accountId,
      amountPence: parsePence(v.amount) ?? 0,
      frequency: v.frequency,
      intervalMonths: v.frequency === "custom" ? Number(v.intervalMonths) : null,
      startsOn: v.startsOn,
      collectionDay: once ? Number(v.startsOn.slice(8, 10)) : Number(v.collectionDay),
      method: v.method,
      notes: v.notes.trim() || null,
      // A one-off payment doesn't renew or come after a trial.
      renewalOn: once ? null : v.renewalOn || null,
      trialEndsOn: once ? null : v.trialEndsOn || null,
    }),
  );

  return (
    <form onSubmit={submit} className="grid gap-4" noValidate>
      <Field id="name" label="Name" error={errors.name?.message}>
        <Input id="name" placeholder="e.g. Council tax" autoComplete="off" {...register("name")} />
      </Field>

      <Field id="amount" label="Amount" error={errors.amount?.message}>
        <div className="relative">
          <span className="text-muted-foreground pointer-events-none absolute inset-y-0 left-3 flex items-center">
            £
          </span>
          <Input
            id="amount"
            inputMode="decimal"
            className="pl-7"
            placeholder="0.00"
            {...register("amount")}
          />
        </div>
      </Field>

      <Field id="accountId" label="Leaves from" error={errors.accountId?.message}>
        <Controller
          control={control}
          name="accountId"
          render={({ field }) => (
            <Select value={field.value} onValueChange={field.onChange}>
              <SelectTrigger id="accountId" className="w-full">
                <SelectValue placeholder="Choose an account" />
              </SelectTrigger>
              <SelectContent>
                {accounts.map((a) => (
                  <SelectItem key={a.id} value={a.id}>
                    {a.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
        />
      </Field>

      <Field id="frequency" label="How often" error={errors.frequency?.message}>
        <Controller
          control={control}
          name="frequency"
          render={({ field }) => (
            <Select value={field.value} onValueChange={field.onChange}>
              <SelectTrigger id="frequency" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {BILL_FREQUENCIES.map((f) => (
                  <SelectItem key={f} value={f}>
                    {FREQUENCY_LABELS[f]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
        />
      </Field>

      {frequency === "custom" && (
        <Field
          id="intervalMonths"
          label="Every how many months?"
          error={errors.intervalMonths?.message}
        >
          <Input
            id="intervalMonths"
            inputMode="numeric"
            placeholder="6"
            {...register("intervalMonths")}
          />
        </Field>
      )}

      <Field
        id="startsOn"
        label={once ? "Date it's paid" : "Next collection date"}
        hint={
          once
            ? "If it falls on a weekend or bank holiday, it's planned for the next working day."
            : "The usual date, even if it sometimes moves for a weekend or bank holiday."
        }
        error={errors.startsOn?.message}
      >
        <Input id="startsOn" type="date" {...register("startsOn")} />
      </Field>

      {!once && (
        <Field
          id="collectionDay"
          label="Day of the month"
          hint={
            collectionDay >= 29
              ? "In shorter months it's taken on the last day."
              : "Usually the same as the date above."
          }
          error={errors.collectionDay?.message}
        >
          <Input
            id="collectionDay"
            inputMode="numeric"
            className="w-24"
            {...register("collectionDay")}
          />
        </Field>
      )}

      <Field id="method" label="How it's paid" error={errors.method?.message}>
        <Controller
          control={control}
          name="method"
          render={({ field }) => (
            <Select value={field.value} onValueChange={field.onChange}>
              <SelectTrigger id="method" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {BILL_METHODS.map((m) => (
                  <SelectItem key={m} value={m}>
                    {METHOD_LABELS[m]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
        />
      </Field>

      {!once && (
        <>
          <Field
            id="renewalOn"
            label="Renews or contract ends (optional)"
            hint={
              frequency === "annual"
                ? "Leave empty and you'll hear about it four weeks before the next yearly payment."
                : "You'll get a heads-up about four weeks before, to compare prices."
            }
            error={errors.renewalOn?.message}
          >
            <Input id="renewalOn" type="date" {...register("renewalOn")} />
          </Field>

          <Field
            id="trialEndsOn"
            label="Free trial ends (optional)"
            hint="You'll get a reminder three days before, in case you'd rather cancel."
            error={errors.trialEndsOn?.message}
          >
            <Input id="trialEndsOn" type="date" {...register("trialEndsOn")} />
          </Field>
        </>
      )}

      <Field id="notes" label="Notes (optional)" error={errors.notes?.message}>
        <Textarea id="notes" rows={2} {...register("notes")} />
      </Field>

      <Button type="submit" size="lg" disabled={busy}>
        {submitLabel}
      </Button>
    </form>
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
