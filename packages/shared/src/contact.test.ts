import { describe, expect, test } from "bun:test";
import { applyContact, contactEffect, whatsappLink } from "./contact";

const DAY = 86_400_000;
const start = new Date("2026-12-01T12:00:00Z");
const at = new Date("2026-12-11T12:00:00Z"); // 10 days later

describe("applyContact", () => {
  test("a call where you spoke restarts the clock, in either direction", () => {
    expect(applyContact(start, "call", { type: "call", outcome: "reached", at })).toEqual(at);
  });

  test("a visit restarts the clock", () => {
    expect(applyContact(start, "call", { type: "visit", outcome: "reached", at })).toEqual(at);
  });

  test("a text to a call-mode person takes 40% off the elapsed time", () => {
    const next = applyContact(start, "call", { type: "text", outcome: "reached", at });
    expect((at.getTime() - next.getTime()) / DAY).toBeCloseTo(6);
  });

  test("the share is the user's setting", () => {
    const next = applyContact(start, "call", { type: "text", outcome: "reached", at }, 25);
    expect((at.getTime() - next.getTime()) / DAY).toBeCloseTo(7.5);
  });

  test("a text to a text-mode person restarts the clock", () => {
    expect(applyContact(start, "text", { type: "text", outcome: "reached", at })).toEqual(at);
  });

  test("a voicemail counts like a text", () => {
    expect(contactEffect("call", { type: "call", outcome: "message" })).toBe("partial");
    expect(contactEffect("text", { type: "call", outcome: "message" })).toBe("full");
  });

  test("no answer changes nothing", () => {
    expect(applyContact(start, "call", { type: "call", outcome: "no_answer", at })).toBe(start);
  });

  test("an older contact than the clock never moves it backwards", () => {
    const before = new Date(start.getTime() - DAY);
    expect(applyContact(start, "call", { type: "call", outcome: "reached", at: before })).toBe(
      start,
    );
    expect(applyContact(start, "call", { type: "text", outcome: "reached", at: before })).toBe(
      start,
    );
  });
});

test("whatsappLink keeps digits only", () => {
  expect(whatsappLink("+447700900123")).toBe("https://wa.me/447700900123");
});
