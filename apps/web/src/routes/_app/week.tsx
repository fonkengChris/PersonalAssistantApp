import { createFileRoute } from "@tanstack/react-router";
import { EmptyState, Page } from "@/components/page";

export const Route = createFileRoute("/_app/week")({
  component: () => (
    <Page title="This week" intro="Your plan of calls and texts, slot by slot.">
      <EmptyState>Your weekly plan will appear here once you've set up time slots.</EmptyState>
    </Page>
  ),
});
