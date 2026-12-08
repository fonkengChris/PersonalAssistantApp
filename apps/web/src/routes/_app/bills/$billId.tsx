import { createFileRoute, Link } from "@tanstack/react-router";
import { ChevronLeft } from "lucide-react";
import { EmptyState, Page } from "@/components/page";

export const Route = createFileRoute("/_app/bills/$billId")({
  component: () => (
    <Page title="Bill">
      <Link to="/bills" className="text-muted-foreground inline-flex items-center gap-1 text-sm">
        <ChevronLeft className="size-4" aria-hidden /> Bills
      </Link>
      <EmptyState>Amount, collection day, account and history will live here.</EmptyState>
    </Page>
  ),
});
