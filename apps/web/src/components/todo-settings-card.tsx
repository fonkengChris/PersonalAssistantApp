import { REMIND_BEFORE_OPTIONS, remindBeforeLabel } from "@pa/shared";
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
import { meQuery } from "@/lib/queries";

/** How early a new to-do's reminder comes, unless you pick otherwise when adding it. */
export function TodoSettingsCard() {
  const me = useQuery(meQuery);
  const queryClient = useQueryClient();
  const save = useMutation({
    mutationFn: async (todoRemindBeforeMin: number) =>
      unwrap(await api.settings.$patch({ json: { todoRemindBeforeMin } })),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: meQuery.queryKey });
      toast.success("Saved.");
    },
    onError: (err) => toast.error(err.message),
  });

  const settings = me.data?.settings;
  if (!settings) return null;

  return (
    <Card>
      <CardHeader>
        <CardTitle>To-dos</CardTitle>
        <CardDescription>
          When a new to-do reminds you. You can change it for each one. To-do reminders come even in
          quiet hours, since you chose the time.
        </CardDescription>
      </CardHeader>
      <CardContent className="grid gap-2">
        <Label htmlFor="todo-default-lead">Remind me</Label>
        <Select
          value={String(settings.todoRemindBeforeMin)}
          onValueChange={(v) => save.mutate(Number(v))}
        >
          <SelectTrigger id="todo-default-lead" className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {REMIND_BEFORE_OPTIONS.map((m) => (
              <SelectItem key={m} value={String(m)}>
                {remindBeforeLabel(m)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </CardContent>
    </Card>
  );
}
