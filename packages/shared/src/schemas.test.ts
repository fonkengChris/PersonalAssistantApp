import { describe, expect, test } from "bun:test";
import { countsAsContact } from "./contact";
import { PushSubscribeSchema, PushUnsubscribeSchema } from "./push";
import {
  AccountUpdateSchema,
  BillCreateSchema,
  BillUpdateSchema,
  CircleUpdateSchema,
  ContactCreateSchema,
  customIntervalOk,
  FollowUpCreateSchema,
  FollowUpUpdateSchema,
  PersonUpdateSchema,
  PlanItemChangeSchema,
  personProblem,
  SettingsUpdateSchema,
  SlotUpdateSchema,
} from "./schemas";

const ok = (s: { safeParse(v: unknown): { success: boolean } }, v: unknown) =>
  s.safeParse(v).success;

describe("bill schemas", () => {
  const bill = {
    accountId: "6f1c5e5e-8d0b-4f7e-9a59-2f0a6a3b1c11",
    name: "Gym",
    amountPence: 2500,
    collectionDay: 3,
    startsOn: "2026-12-03",
  };

  test("custom bills need an interval, and only custom bills", () => {
    expect(customIntervalOk({ frequency: "custom", intervalMonths: 6 })).toBe(true);
    expect(customIntervalOk({ frequency: "monthly", intervalMonths: null })).toBe(true);
    expect(ok(BillCreateSchema, { ...bill, frequency: "custom", intervalMonths: 6 })).toBe(true);
    expect(ok(BillCreateSchema, { ...bill, frequency: "custom" })).toBe(false);
    expect(ok(BillCreateSchema, { ...bill, frequency: "monthly", startsOn: "2026-02-30" })).toBe(
      false,
    );
  });

  test("empty updates are refused everywhere", () => {
    for (const s of [
      BillUpdateSchema,
      AccountUpdateSchema,
      CircleUpdateSchema,
      SettingsUpdateSchema,
      PersonUpdateSchema,
    ]) {
      expect(ok(s, {})).toBe(false);
    }
    expect(ok(CircleUpdateSchema, { defaultRhythmDays: 21 })).toBe(true);
    expect(ok(SettingsUpdateSchema, { billWarningDays: 5 })).toBe(true);
  });
});

test("personProblem covers years and anniversaries", () => {
  expect(personProblem({ birthYear: 1960 })).toMatch(/birth year/);
  expect(personProblem({ anniversaryMonth: 6 })).toMatch(/anniversary needs/);
  expect(personProblem({ anniversaryMonth: 6, anniversaryDay: 31 })).toMatch(/real date/);
  expect(personProblem({ anniversaryMonth: 6, anniversaryDay: 30 })).toBeNull();
});

test("contact schema pairs types with channels", () => {
  const base = { direction: "out", outcome: "reached" };
  expect(ok(ContactCreateSchema, { ...base, type: "call", channel: "whatsapp" })).toBe(true);
  expect(ok(ContactCreateSchema, { ...base, type: "text", channel: "phone" })).toBe(false);
  expect(
    ok(ContactCreateSchema, {
      ...base,
      type: "visit",
      channel: "in_person",
      at: "2026-12-08T12:00:00Z",
    }),
  ).toBe(true);
  expect(countsAsContact("message")).toBe(true);
  expect(countsAsContact("no_answer")).toBe(false);
});

test("push subscriptions must be https", () => {
  const sub = { endpoint: "https://fcm.googleapis.com/x", keys: { p256dh: "k", auth: "a" } };
  expect(ok(PushSubscribeSchema, sub)).toBe(true);
  expect(ok(PushSubscribeSchema, { ...sub, endpoint: "http://fcm.googleapis.com/x" })).toBe(false);
  expect(ok(PushUnsubscribeSchema, { endpoint: sub.endpoint })).toBe(true);
});

test("follow-ups take text and an optional date", () => {
  expect(ok(FollowUpCreateSchema, { text: "Ask how the interview went" })).toBe(true);
  expect(ok(FollowUpCreateSchema, { text: "Interview", dueAfter: "2026-12-15" })).toBe(true);
  expect(ok(FollowUpCreateSchema, { text: "Interview", dueAfter: "2026-02-30" })).toBe(false);
  expect(ok(FollowUpCreateSchema, { text: "  " })).toBe(false);
  expect(ok(FollowUpUpdateSchema, { done: true })).toBe(true);
  expect(ok(FollowUpUpdateSchema, {})).toBe(false);
  const contact = { type: "call", channel: "phone", direction: "out", outcome: "reached" };
  expect(
    ok(ContactCreateSchema, {
      ...contact,
      followUpsDone: ["7a6c1b9e-1d2f-4f3a-9b8c-1234567890ab"],
      followUp: { text: "Ask about the move", dueAfter: "2027-01-10" },
    }),
  ).toBe(true);
  expect(ok(ContactCreateSchema, { ...contact, followUpsDone: ["nope"] })).toBe(false);
});

test("slot and plan changes need something to change", () => {
  expect(ok(SlotUpdateSchema, {})).toBe(false);
  expect(ok(SlotUpdateSchema, { lengthMin: 30 })).toBe(true);
  const id = "7a6c1b9e-1d2f-4f3a-9b8c-1234567890ab";
  expect(ok(PlanItemChangeSchema, {})).toBe(false);
  expect(ok(PlanItemChangeSchema, { slotId: id })).toBe(false);
  expect(ok(PlanItemChangeSchema, { slotId: id, occursOn: "2026-12-10" })).toBe(true);
  expect(ok(PlanItemChangeSchema, { personId: id })).toBe(true);
});
