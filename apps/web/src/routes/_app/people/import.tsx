import { normalisePhone } from "@pa/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { ChevronLeft, Contact } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { EmptyState, Page } from "@/components/page";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { api, unwrap } from "@/lib/api";
import { canPickContacts, pickContacts } from "@/lib/contacts";
import { circlesQuery, peopleQuery } from "@/lib/queries";

export const Route = createFileRoute("/_app/people/import")({ component: ImportPeople });

type Row = {
  key: string;
  name: string;
  /** Every number saved for them, as E.164 where it could be read. */
  numbers: { raw: string; e164: string | null }[];
  /** Index into `numbers` of the one to use. */
  chosen: number;
  include: boolean;
  /** Their number is already on someone in the app. */
  known: boolean;
};

function ImportPeople() {
  const circles = useQuery(circlesQuery);
  const people = useQuery(peopleQuery);
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [rows, setRows] = useState<Row[]>([]);
  const [circleId, setCircleId] = useState("");
  const [sameWhatsapp, setSameWhatsapp] = useState(true);
  const supported = canPickContacts();

  const knownNumbers = new Set(
    (people.data ?? []).flatMap((p) => [p.phoneE164, p.whatsappE164]).filter(Boolean),
  );

  async function pick() {
    try {
      const picked = await pickContacts();
      setRows((current) => {
        const seen = new Set(current.map((r) => r.key));
        const added = picked
          .map((c) => {
            const numbers = c.numbers.map((raw) => ({ raw, e164: normalisePhone(raw) }));
            // Prefer a number that reads cleanly, mobiles first (UK mobiles start +447).
            const readable = numbers.findIndex((n) => n.e164?.startsWith("+447"));
            const chosen =
              readable >= 0
                ? readable
                : Math.max(
                    0,
                    numbers.findIndex((n) => n.e164),
                  );
            const known = numbers.some((n) => n.e164 && knownNumbers.has(n.e164));
            return {
              key: `${c.name}|${c.numbers.join(",")}`,
              name: c.name,
              numbers,
              chosen,
              include: !known,
              known,
            };
          })
          .filter((r) => !seen.has(r.key));
        return [...current, ...added];
      });
    } catch {
      toast.error("Your contacts couldn't be opened. You can add people by hand instead.");
    }
  }

  const chosen = rows.filter((r) => r.include);
  const update = (key: string, patch: Partial<Row>) =>
    setRows((rs) => rs.map((r) => (r.key === key ? { ...r, ...patch } : r)));

  const save = useMutation({
    mutationFn: async () => {
      const list = chosen.map((r) => {
        const phone = r.numbers[r.chosen]?.e164 ?? null;
        return { name: r.name, phone, whatsapp: sameWhatsapp ? phone : null };
      });
      return unwrap(await api.people.import.$post({ json: { circleId, people: list } }));
    },
    onSuccess: async ({ added, skipped }) => {
      await queryClient.invalidateQueries({ queryKey: ["people"] });
      const circle = circles.data?.find((c) => c.id === circleId)?.name ?? "the circle";
      toast.success(
        `${added.length === 1 ? "1 person" : `${added.length} people`} added to ${circle}.` +
          (skipped.length ? ` ${skipped.length} already here, so left as they were.` : ""),
      );
      await navigate({ to: "/people", search: { circle: circleId } });
    },
    onError: (err) => toast.error(err.message),
  });

  const back = (
    <Link to="/people" className="text-muted-foreground inline-flex items-center gap-1 text-sm">
      <ChevronLeft className="size-4" aria-hidden /> People
    </Link>
  );

  if (!supported) {
    return (
      <Page title="From your contacts">
        {back}
        <EmptyState>
          This browser can't open your contacts. Chrome on Android can, from the installed app. Here
          you can{" "}
          <Link to="/people/new" className="underline">
            add people one by one
          </Link>
          .
        </EmptyState>
      </Page>
    );
  }

  return (
    <Page
      title="From your contacts"
      intro="Pick a few people at a time, all for the same circle. You can move anyone later."
    >
      {back}

      <Button variant={rows.length ? "outline" : "default"} size="lg" onClick={pick}>
        <Contact aria-hidden /> {rows.length ? "Pick more" : "Open my contacts"}
      </Button>

      {rows.length > 0 && (
        <>
          <Card className="py-0">
            <ul className="divide-y">
              {rows.map((r) => {
                const number = r.numbers[r.chosen];
                return (
                  <li key={r.key} className="flex items-start gap-3 px-4 py-3">
                    <input
                      type="checkbox"
                      aria-label={`Add ${r.name}`}
                      className="mt-1 size-4 accent-current"
                      checked={r.include}
                      onChange={(e) => update(r.key, { include: e.target.checked })}
                    />
                    <div className="grid min-w-0 flex-1 gap-1">
                      <span className="truncate font-medium">{r.name}</span>
                      {r.numbers.length > 1 ? (
                        <select
                          aria-label={`Number for ${r.name}`}
                          className="bg-background h-8 rounded-md border px-2 text-sm"
                          value={r.chosen}
                          onChange={(e) => update(r.key, { chosen: Number(e.target.value) })}
                        >
                          {r.numbers.map((n, i) => (
                            <option key={n.raw} value={i}>
                              {n.e164 ?? `${n.raw} (not recognised)`}
                            </option>
                          ))}
                        </select>
                      ) : (
                        <span className="text-muted-foreground text-xs">
                          {number?.e164 ?? (number ? `${number.raw}: not recognised` : "No number")}
                        </span>
                      )}
                      {number && !number.e164 && (
                        <span className="text-muted-foreground text-xs">
                          They'll be added without a number. You can fix it on their page.
                        </span>
                      )}
                      {r.known && (
                        <span className="text-muted-foreground text-xs">
                          Already in your people.
                        </span>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          </Card>

          <div className="grid gap-2">
            <Label htmlFor="import-circle">Add them to</Label>
            <Select value={circleId} onValueChange={setCircleId}>
              <SelectTrigger id="import-circle" className="w-full">
                <SelectValue placeholder="Choose a circle" />
              </SelectTrigger>
              <SelectContent>
                {(circles.data ?? []).map((c) => (
                  <SelectItem key={c.id} value={c.id}>
                    {c.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              className="size-4 accent-current"
              checked={sameWhatsapp}
              onChange={(e) => setSameWhatsapp(e.target.checked)}
            />
            They're on WhatsApp with the same numbers
          </label>

          <Button
            size="lg"
            disabled={!circleId || chosen.length === 0 || save.isPending}
            onClick={() => save.mutate()}
          >
            Add {chosen.length === 1 ? "1 person" : `${chosen.length} people`}
          </Button>
          <Link to="/people" className={buttonVariants({ variant: "ghost" })}>
            Cancel
          </Link>
        </>
      )}
    </Page>
  );
}
