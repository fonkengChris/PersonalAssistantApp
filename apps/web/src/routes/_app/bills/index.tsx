import { createFileRoute } from "@tanstack/react-router";
import { EmptyState, Page } from "@/components/page";

export const Route = createFileRoute("/_app/bills/")({
  component: () => (
    <Page title="Bills" intro="What's leaving each account, and when.">
      <EmptyState>No bills yet. Adding accounts and bills comes in the next stage.</EmptyState>
    </Page>
  ),
});
