import { createFileRoute, Link } from "@tanstack/react-router";
import { ChevronLeft } from "lucide-react";
import { EmptyState, Page } from "@/components/page";

export const Route = createFileRoute("/_app/people/$personId")({
  component: () => (
    <Page title="Person">
      <Link to="/people" className="text-muted-foreground inline-flex items-center gap-1 text-sm">
        <ChevronLeft className="size-4" aria-hidden /> People
      </Link>
      <EmptyState>Rhythm, notes, follow-ups and contact history will live here.</EmptyState>
    </Page>
  ),
});
