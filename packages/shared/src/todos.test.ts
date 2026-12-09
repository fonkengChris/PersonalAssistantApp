import { describe, expect, test } from "bun:test";
import { TodoCreateSchema, TodoUpdateSchema } from "./schemas";
import { remindAt, remindBeforeLabel, TODO_LATE_MS, todoReminderDue } from "./todos";
import { fromLocal } from "./zones";

const at = (iso: string) => new Date(iso);

describe("remindAt", () => {
  test("subtracts the lead time", () => {
    expect(remindAt(at("2026-12-09T14:30:00Z"), 15)).toEqual(at("2026-12-09T14:15:00Z"));
    expect(remindAt(at("2026-12-09T14:30:00Z"), 0)).toEqual(at("2026-12-09T14:30:00Z"));
    expect(remindAt(at("2026-12-09T14:30:00Z"), 1440)).toEqual(at("2026-12-08T14:30:00Z"));
  });

  test("the day before is 24 real hours across the clocks going forward", () => {
    // 09:00 BST on Monday 30 March 2026 is 08:00 UTC; 24 h earlier is 08:00 GMT on Sunday.
    const due = fromLocal("2026-03-30", "09:00", "Europe/London");
    expect(due).toEqual(at("2026-03-30T08:00:00Z"));
    expect(remindAt(due, 1440)).toEqual(at("2026-03-29T08:00:00Z"));
  });
});

describe("todoReminderDue", () => {
  const todo = { dueAt: at("2026-12-09T14:30:00Z"), remindBeforeMin: 15, doneAt: null };

  test("not before the reminder time", () => {
    expect(todoReminderDue(todo, at("2026-12-09T14:14:59Z"))).toBe(false);
  });

  test("from the reminder time until 30 minutes after the to-do", () => {
    expect(todoReminderDue(todo, at("2026-12-09T14:15:00Z"))).toBe(true);
    expect(todoReminderDue(todo, at("2026-12-09T14:30:00Z"))).toBe(true);
    expect(todoReminderDue(todo, new Date(todo.dueAt.getTime() + TODO_LATE_MS - 1))).toBe(true);
    expect(todoReminderDue(todo, new Date(todo.dueAt.getTime() + TODO_LATE_MS))).toBe(false);
  });

  test("at the time", () => {
    const now = { ...todo, remindBeforeMin: 0 };
    expect(todoReminderDue(now, at("2026-12-09T14:29:59Z"))).toBe(false);
    expect(todoReminderDue(now, at("2026-12-09T14:30:00Z"))).toBe(true);
  });

  test("never once done", () => {
    expect(todoReminderDue({ ...todo, doneAt: at("2026-12-09T10:00:00Z") }, todo.dueAt)).toBe(
      false,
    );
  });
});

test("labels", () => {
  expect(remindBeforeLabel(0)).toBe("At the time");
  expect(remindBeforeLabel(5)).toBe("5 minutes before");
  expect(remindBeforeLabel(60)).toBe("1 hour before");
  expect(remindBeforeLabel(1440)).toBe("The day before");
});

describe("schemas", () => {
  test("create accepts a local date and time and an allowed lead", () => {
    const v = TodoCreateSchema.parse({
      title: " Book the MOT ",
      date: "2026-12-10",
      time: "09:00",
      remindBeforeMin: 30,
    });
    expect(v).toEqual({
      title: "Book the MOT",
      date: "2026-12-10",
      time: "09:00",
      remindBeforeMin: 30,
    });
  });

  test("create rejects odd leads and bad times", () => {
    const base = { title: "x", date: "2026-12-10", time: "09:00" };
    expect(TodoCreateSchema.safeParse({ ...base, remindBeforeMin: 7 }).success).toBe(false);
    expect(TodoCreateSchema.safeParse({ ...base, time: "25:00" }).success).toBe(false);
    expect(TodoCreateSchema.safeParse({ ...base, title: " " }).success).toBe(false);
  });

  test("update needs date and time together", () => {
    expect(TodoUpdateSchema.safeParse({ date: "2026-12-10" }).success).toBe(false);
    expect(TodoUpdateSchema.safeParse({ date: "2026-12-10", time: "10:00" }).success).toBe(true);
    expect(TodoUpdateSchema.safeParse({ done: true }).success).toBe(true);
    expect(TodoUpdateSchema.safeParse({}).success).toBe(false);
  });
});
