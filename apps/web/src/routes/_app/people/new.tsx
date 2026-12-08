import { DEFAULTS, type PersonCreate } from "@pa/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { ChevronLeft } from "lucide-react";
import { toast } from "sonner";
import { z } from "zod";
import { Page } from "@/components/page";
import { PersonForm } from "@/components/person-form";
import { api, unwrap } from "@/lib/api";
import { circlesQuery, meQuery } from "@/lib/queries";

export const Route = createFileRoute("/_app/people/new")({
  validateSearch: z.object({ circle: z.string().optional() }),
  component: NewPerson,
});

function NewPerson() {
  const { circle } = Route.useSearch();
  const circles = useQuery(circlesQuery);
  const me = useQuery(meQuery);
  const queryClient = useQueryClient();
  const navigate = useNavigate();

  const create = useMutation({
    mutationFn: async (person: PersonCreate) => unwrap(await api.people.$post({ json: person })),
    onSuccess: async (person) => {
      await queryClient.invalidateQueries({ queryKey: ["people"] });
      toast.success(`${person.name} added.`);
      await navigate({ to: "/people/$personId", params: { personId: person.id } });
    },
  });

  return (
    <Page title="Add someone">
      <Link to="/people" className="text-muted-foreground inline-flex items-center gap-1 text-sm">
        <ChevronLeft className="size-4" aria-hidden /> People
      </Link>
      {circles.isPending || me.isPending ? (
        <p className="text-muted-foreground text-sm">Loading…</p>
      ) : circles.isError ? (
        <p className="text-destructive text-sm">Couldn't load your circles. Please try again.</p>
      ) : (
        <>
          <PersonForm
            circles={circles.data}
            defaultCircleId={circle}
            userTimeZone={me.data?.settings?.timeZone ?? DEFAULTS.timeZone}
            submitLabel="Save"
            busy={create.isPending}
            onSubmit={(p) => create.mutate(p)}
          />
          {create.error && (
            <p role="alert" className="text-destructive text-sm">
              {create.error.message}
            </p>
          )}
        </>
      )}
    </Page>
  );
}
