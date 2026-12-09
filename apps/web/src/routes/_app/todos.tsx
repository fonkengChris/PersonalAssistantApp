import { addDays } from "@pa/shared";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { Plus } from "lucide-react";
import { useState } from "react";
import { EmptyState, Page } from "@/components/page";
import { TodoRow, TodoSheet } from "@/components/todos";
import { Button } from "@/components/ui/button";
import { type TodoItem, todosQuery } from "@/lib/queries";

export const Route = createFileRoute("/_app/todos")({ component: Todos });

function Todos() {
  const list = useQuery(todosQuery);
  // null = closed; "new" = adding; a to-do = editing it.
  const [sheet, setSheet] = useState<TodoItem | "new" | null>(null);

  return (
    <Page title="To-dos" intro="Things you mean to get to, with a nudge before each one.">
      <Button size="lg" className="justify-self-start" onClick={() => setSheet("new")}>
        <Plus aria-hidden /> Add a to-do
      </Button>

      {list.isPending ? (
        <p className="text-muted-foreground text-sm">Loading…</p>
      ) : list.isError ? (
        <p className="text-destructive text-sm">Couldn't load your to-dos just now.</p>
      ) : (
        <TodoGroups today={list.data.today} todos={list.data.todos} onEdit={setSheet} />
      )}

      <TodoSheet
        open={sheet !== null}
        todo={sheet === "new" ? null : sheet}
        onClose={() => setSheet(null)}
      />
    </Page>
  );
}

function TodoGroups({
  today,
  todos,
  onEdit,
}: {
  today: string;
  todos: TodoItem[];
  onEdit: (t: TodoItem) => void;
}) {
  const open = todos.filter((t) => t.doneAt === null);
  const done = todos.filter((t) => t.doneAt !== null);
  const tomorrow = addDays(today, 1);
  const groups = [
    {
      id: "earlier",
      title: "Earlier, still to do",
      items: open.filter((t) => t.localDate < today),
    },
    { id: "today", title: "Today", items: open.filter((t) => t.localDate === today) },
    { id: "tomorrow", title: "Tomorrow", items: open.filter((t) => t.localDate === tomorrow) },
    { id: "later", title: "Later", items: open.filter((t) => t.localDate > tomorrow) },
  ].filter((g) => g.items.length > 0);

  return (
    <>
      {groups.length === 0 && (
        <EmptyState>
          Nothing planned. When something comes to mind that you'll do later, add it here and you'll
          get a reminder before it's time.
        </EmptyState>
      )}
      {groups.map((g) => (
        <section key={g.id} aria-labelledby={`todos-${g.id}`} className="grid gap-2">
          <h2 id={`todos-${g.id}`} className="text-xl font-bold">
            {g.title}
          </h2>
          <ul className="bg-card divide-y rounded-3xl px-4">
            {g.items.map((t) => (
              <TodoRow key={t.id} todo={t} today={today} onEdit={onEdit} />
            ))}
          </ul>
        </section>
      ))}
      {done.length > 0 && (
        <details className="grid gap-2">
          <summary className="text-muted-foreground cursor-pointer text-sm">
            Done this week ({done.length})
          </summary>
          <ul className="bg-card mt-2 divide-y rounded-3xl px-4">
            {done.map((t) => (
              <TodoRow key={t.id} todo={t} today={today} onEdit={onEdit} />
            ))}
          </ul>
        </details>
      )}
    </>
  );
}
