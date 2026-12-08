import { createFileRoute } from "@tanstack/react-router";
import { EmptyState, Page } from "@/components/page";

export const Route = createFileRoute("/_app/")({ component: Today });

function Today() {
  const { session } = Route.useRouteContext();
  const firstName = session.user.name.split(" ")[0];
  return (
    <Page title={`Hello, ${firstName}`} intro="Here's what today looks like.">
      <EmptyState>
        Nothing planned yet. Once you've added your people and bills, today's calls, texts and bills
        leaving your accounts will show up here.
      </EmptyState>
    </Page>
  );
}
