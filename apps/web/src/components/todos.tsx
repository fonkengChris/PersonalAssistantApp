import {
  addDays,
  DEFAULTS,
  localTime,
  localToday,
  REMIND_BEFORE_OPTIONS,
  remindBeforeLabel,
} from "@pa/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { Bell, Check, ChevronRight, Trash2, Undo2 } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { DayTile } from "@/components/day-tile";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet";
import { Textarea } from "@/components/ui/textarea";
import { api, unwrap } from "@/lib/api";
import { formatDay } from "@/lib/format";
import { meQuery, type TodoItem, todosQuery } from "@/lib/queries";

/** Tick off (with Undo), tick back, and remove. */
export function useTodoActions() {
  const queryClient = useQueryClient();
  const refresh = () => queryClient.invalidateQueries({ queryKey: todosQuery.queryKey });

  const tick = useMutation({
    mutationFn: async ({ id, done }: { id: string; done: boolean }) =>
      unwrap(await api.todos[":id"].$patch({ param: { id }, json: { done } })),
    onSuccess: async (row, { done }) => {
      await refresh();
      if (done) {
        toast.success(`Done: ${row.title}.`, {
          action: { label: "Undo", onClick: () => tick.mutate({ id: row.id, done: false }) },
        });
      }
    },
    onError: (err) => toast.error(err.message),
  });

  const remove = useMutation({
    mutationFn: async (id: string) => unwrap(await api.todos[":id"].$delete({ param: { id } })),
    onSuccess: refresh,
    onError: (err) => toast.error(err.message),
  });

  return { tick, remove };
}

/** One to-do: its day, time and title, the reminder lead, and a tick. Tapping it edits it. */
export function TodoRow({
  todo,
  today,
  onEdit,
  showDay = true,
}: {
  todo: TodoItem;
  today: string;
  onEdit: (todo: TodoItem) => void;
  showDay?: boolean;
}) {
  const { tick } = useTodoActions();
  const done = todo.doneAt !== null;
  const earlier = !done && todo.localDate < today;
  return (
    <li className="flex items-center gap-3 py-3">
      {showDay && <DayTile date={todo.localDate} today={today} />}
      <button
        type="button"
        onClick={() => onEdit(todo)}
        className="grid min-w-0 flex-1 text-left"
        title="Edit"
      >
        <span className={`truncate font-bold ${done ? "text-muted-foreground line-through" : ""}`}>
          {todo.title}
        </span>
        <span
          className={`flex flex-wrap items-center gap-x-2 text-sm ${earlier ? "text-destructive" : "text-muted-foreground"}`}
        >
          <span className="tabular-nums">
            {earlier ? `Was ${formatDay(todo.localDate, today)}, ` : ""}
            {todo.localTime}
          </span>
          {!done && (
            <span className="inline-flex items-center gap-1 text-xs">
              <Bell className="size-3" aria-hidden />
              {remindBeforeLabel(todo.remindBeforeMin).toLowerCase()}
            </span>
          )}
        </span>
        {todo.notes && <span className="text-muted-foreground truncate text-xs">{todo.notes}</span>}
      </button>
      {done ? (
        <Button
          size="icon"
          variant="ghost"
          aria-label={`Not done yet: ${todo.title}`}
          disabled={tick.isPending}
          onClick={() => tick.mutate({ id: todo.id, done: false })}
        >
          <Undo2 aria-hidden />
        </Button>
      ) : (
        <Button
          size="icon-lg"
          variant="outline"
          aria-label={`Done: ${todo.title}`}
          disabled={tick.isPending}
          onClick={() => tick.mutate({ id: todo.id, done: true })}
        >
          <Check aria-hidden />
        </Button>
      )}
    </li>
  );
}

/** The next whole hour in the user's zone, as a date and "HH:00". */
function nextHour(timeZone: string) {
  const now = new Date();
  const today = localToday(now, timeZone);
  const hour = Number(localTime(now, timeZone).slice(0, 2)) + 1;
  return hour >= 24
    ? { date: addDays(today, 1), time: "09:00" }
    : { date: today, time: `${String(hour).padStart(2, "0")}:00` };
}

/**
 * Add or edit a to-do. `todo` null with `open` adds a new one; a to-do edits it (and offers
 * removing it).
 */
export function TodoSheet({
  open,
  todo,
  onClose,
}: {
  open: boolean;
  todo: TodoItem | null;
  onClose: () => void;
}) {
  const me = useQuery(meQuery);
  const queryClient = useQueryClient();
  const { remove } = useTodoActions();
  const timeZone = me.data?.settings?.timeZone ?? DEFAULTS.timeZone;
  const defaultLead = me.data?.settings?.todoRemindBeforeMin ?? DEFAULTS.todoRemindBeforeMin;

  const [title, setTitle] = useState("");
  const [notes, setNotes] = useState("");
  const [date, setDate] = useState("");
  const [time, setTime] = useState("");
  const [lead, setLead] = useState(String(defaultLead));

  // Fill the form each time the sheet opens.
  useEffect(() => {
    if (!open) return;
    if (todo) {
      setTitle(todo.title);
      setNotes(todo.notes ?? "");
      setDate(todo.localDate);
      setTime(todo.localTime);
      setLead(String(todo.remindBeforeMin));
    } else {
      const next = nextHour(timeZone);
      setTitle("");
      setNotes("");
      setDate(next.date);
      setTime(next.time);
      setLead(String(defaultLead));
    }
  }, [open, todo, timeZone, defaultLead]);

  const save = useMutation({
    mutationFn: async () => {
      const json = {
        title,
        notes: notes.trim() || null,
        date,
        time,
        remindBeforeMin: Number(lead),
      };
      return todo
        ? unwrap(await api.todos[":id"].$patch({ param: { id: todo.id }, json }))
        : unwrap(await api.todos.$post({ json }));
    },
    onSuccess: async (row) => {
      await queryClient.invalidateQueries({ queryKey: todosQuery.queryKey });
      onClose();
      const today = localToday(new Date(), timeZone);
      toast.success(
        todo
          ? "Saved."
          : `Noted for ${formatDay(row.localDate, today).replace(/^T/, "t")} at ${row.localTime}.`,
      );
    },
    onError: (err) => toast.error(err.message),
  });

  const today = localToday(new Date(), timeZone);
  const ready = title.trim() !== "" && date !== "" && time !== "";

  return (
    <Sheet open={open} onOpenChange={(o) => !o && onClose()}>
      <SheetContent>
        <div className="grid gap-1">
          <SheetTitle>{todo ? "Edit to-do" : "Something to do later"}</SheetTitle>
          <SheetDescription>
            Say when you mean to do it, and you'll get a nudge beforehand.
          </SheetDescription>
        </div>
        <form
          className="grid gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (ready) save.mutate();
          }}
        >
          <div className="grid gap-1.5">
            <Label htmlFor="todo-title">What</Label>
            <Input
              id="todo-title"
              placeholder="e.g. Book the MOT"
              maxLength={200}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              autoFocus={!todo}
            />
          </div>
          <div className="grid grid-cols-[1fr_8rem] gap-2">
            <div className="grid gap-1.5">
              <Label htmlFor="todo-date">Day</Label>
              <Input
                id="todo-date"
                type="date"
                min={todo ? undefined : today}
                value={date}
                onChange={(e) => setDate(e.target.value)}
              />
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="todo-time">Time</Label>
              <Input
                id="todo-time"
                type="time"
                value={time}
                onChange={(e) => setTime(e.target.value)}
              />
            </div>
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="todo-lead">Remind me</Label>
            <Select value={lead} onValueChange={setLead}>
              <SelectTrigger id="todo-lead" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {REMIND_BEFORE_OPTIONS.map((m) => (
                  <SelectItem key={m} value={String(m)}>
                    {remindBeforeLabel(m)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="todo-notes">Notes (optional)</Label>
            <Textarea
              id="todo-notes"
              maxLength={1000}
              rows={2}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
            />
          </div>
          <div className="flex items-center gap-2">
            <Button type="submit" disabled={!ready || save.isPending}>
              {todo ? "Save" : "Add it"}
            </Button>
            <Button type="button" variant="ghost" onClick={onClose}>
              Cancel
            </Button>
            {todo && (
              <Button
                type="button"
                variant="ghost"
                className="text-destructive ml-auto"
                disabled={remove.isPending}
                onClick={() => remove.mutate(todo.id, { onSuccess: onClose })}
              >
                <Trash2 aria-hidden /> Remove
              </Button>
            )}
          </div>
        </form>
      </SheetContent>
    </Sheet>
  );
}

/** Today's to-dos (and any earlier ones still open), for the Today screen. Hidden when none. */
export function TodayTodos() {
  const list = useQuery(todosQuery);
  const [editing, setEditing] = useState<TodoItem | null>(null);
  if (!list.data) return null;
  const { today, todos } = list.data;
  const due = todos.filter((t) => t.doneAt === null && t.localDate <= today);
  if (due.length === 0) return null;

  return (
    <section aria-labelledby="todos-heading" className="grid gap-3">
      <div className="flex items-baseline justify-between gap-3">
        <h2 id="todos-heading" className="text-xl font-bold">
          To do today
        </h2>
        <Link to="/todos" className="text-muted-foreground inline-flex items-center text-sm">
          All to-dos <ChevronRight className="size-4" aria-hidden />
        </Link>
      </div>
      <ul className="bg-card divide-y rounded-3xl px-4">
        {due.map((t) => (
          <TodoRow key={t.id} todo={t} today={today} onEdit={setEditing} showDay={false} />
        ))}
      </ul>
      <TodoSheet open={editing !== null} todo={editing} onClose={() => setEditing(null)} />
    </section>
  );
}
