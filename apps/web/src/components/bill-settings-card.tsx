import type { SettingsUpdate } from "@pa/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { api, unwrap } from "@/lib/api";
import { meQuery, refreshBillData } from "@/lib/queries";

const DAYS = Array.from({ length: 31 }, (_, i) => i + 1);
const ordinal = (n: number) =>
  `${n}${n % 100 >= 11 && n % 100 <= 13 ? "th" : ({ 1: "st", 2: "nd", 3: "rd" }[n % 10] ?? "th")}`;

/** When you're paid, and how early bill warnings come. */
export function BillSettingsCard() {
  const me = useQuery(meQuery);
  const queryClient = useQueryClient();
  const save = useMutation({
    mutationFn: async (patch: SettingsUpdate) => unwrap(await api.settings.$patch({ json: patch })),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: meQuery.queryKey });
      await refreshBillData(queryClient);
      toast.success("Saved.");
    },
    onError: (err) => toast.error(err.message),
  });

  const settings = me.data?.settings;
  if (!settings) return null;
  const rule = settings.paydayRule;

  return (
    <Card>
      <CardHeader>
        <CardTitle>Bills</CardTitle>
        <CardDescription>When you're paid, and how early you'd like a heads-up.</CardDescription>
      </CardHeader>
      <CardContent className="grid gap-4">
        <div className="grid gap-2">
          <Label htmlFor="payday-day">Payday</Label>
          <div className="grid grid-cols-[6rem_1fr] gap-2">
            <Select
              value={String(rule.day)}
              onValueChange={(v) => save.mutate({ paydayRule: { ...rule, day: Number(v) } })}
            >
              <SelectTrigger id="payday-day" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {DAYS.map((d) => (
                  <SelectItem key={d} value={String(d)}>
                    {ordinal(d)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Select
              value={rule.adjust}
              onValueChange={(v) =>
                save.mutate({ paydayRule: { ...rule, adjust: v as typeof rule.adjust } })
              }
            >
              <SelectTrigger aria-label="On weekends and bank holidays" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="previous_working_day">or the working day before</SelectItem>
                <SelectItem value="next_working_day">or the working day after</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <p className="text-muted-foreground text-sm">
            Of each month. When it falls on a weekend or bank holiday, pay moves to a working day.
          </p>
        </div>

        <div className="grid gap-2">
          <Label htmlFor="warning-days">Warn me before a bill leaves</Label>
          <Select
            value={String(settings.billWarningDays)}
            onValueChange={(v) => save.mutate({ billWarningDays: Number(v) })}
          >
            <SelectTrigger id="warning-days" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {[1, 2, 3, 4, 5, 7, 10, 14].map((d) => (
                <SelectItem key={d} value={String(d)}>
                  {d === 1 ? "1 day before" : `${d} days before`}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </CardContent>
    </Card>
  );
}
