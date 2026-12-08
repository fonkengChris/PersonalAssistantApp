import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Check } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { api, unwrap } from "@/lib/api";
import { refreshBillData } from "@/lib/queries";

/** For bills you pay yourself: marks one collection paid, which stops its reminders. */
export function MarkPaidButton({
  eventId,
  name,
  paid,
}: {
  eventId: string;
  name: string;
  paid: boolean;
}) {
  const queryClient = useQueryClient();
  const toggle = useMutation({
    mutationFn: async (next: boolean) =>
      unwrap(
        await api.bills.events[":id"].paid.$post({ param: { id: eventId }, json: { paid: next } }),
      ),
    onSuccess: async (_row, next) => {
      await refreshBillData(queryClient);
      if (next) {
        toast.success(`${name} marked paid.`, {
          action: { label: "Undo", onClick: () => toggle.mutate(false) },
        });
      }
    },
    onError: (err) => toast.error(err.message),
  });

  if (paid) {
    return (
      <span className="text-muted-foreground inline-flex items-center gap-1 text-xs">
        <Check className="size-3.5" aria-hidden /> Paid
      </span>
    );
  }
  return (
    <Button
      size="sm"
      variant="outline"
      disabled={toggle.isPending}
      onClick={() => toggle.mutate(true)}
    >
      Mark paid
    </Button>
  );
}
