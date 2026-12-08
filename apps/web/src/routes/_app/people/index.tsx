import { createFileRoute } from "@tanstack/react-router";
import { EmptyState, Page } from "@/components/page";

export const Route = createFileRoute("/_app/people/")({
  component: () => (
    <Page title="People" intro="Everyone you want to stay close to, by circle.">
      <EmptyState>No one here yet. Adding people comes in a later stage.</EmptyState>
    </Page>
  ),
});
