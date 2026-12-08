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
  PersonUpdateSchema,
  personProblem,
  SettingsUpdateSchema,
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
