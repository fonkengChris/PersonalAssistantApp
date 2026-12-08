import { describe, expect, test } from "bun:test";
import { CallEndedSchema, callOutcome } from "./webhook";

const parse = (v: unknown) => CallEndedSchema.safeParse(v);

describe("call-ended webhook", () => {
  test("takes what Tasker sends, strings and all", () => {
    const r = parse({
      number: "07700 900123",
      direction: "out",
      durationSec: "125",
      endedAt: "1796760000",
    });
    expect(r.success).toBe(true);
    expect(r.data).toEqual({
      number: "07700 900123",
      direction: "out",
      durationSec: 125,
      endedAt: new Date(1796760000 * 1000),
      channel: "phone",
    });
  });

  test("ISO times, milliseconds and loose booleans", () => {
    expect(
      parse({
        number: "+447700900123",
        direction: "in",
        missed: "true",
        endedAt: "2026-12-08T19:05:00Z",
      }).data?.endedAt,
    ).toEqual(new Date("2026-12-08T19:05:00Z"));
    expect(
      parse({ number: "+447700900123", direction: "in", answered: "1", endedAt: 1796760000000 })
        .data?.endedAt,
    ).toEqual(new Date(1796760000000));
    expect(
      parse({ number: "+447700900123", direction: "in", answered: false }).data?.answered,
    ).toBe(false);
  });

  test("refuses what it can't use", () => {
    // An unfilled Tasker variable arrives as its name.
    expect(
      parse({ number: "+447700900123", direction: "out", durationSec: "%CODUR" }).success,
    ).toBe(false);
    expect(parse({ number: "+447700900123", direction: "out" }).success).toBe(false);
    expect(parse({ number: "+447700900123", direction: "sideways", durationSec: 3 }).success).toBe(
      false,
    );
    expect(
      parse({ number: "+447700900123", direction: "in", answered: true, endedAt: "yesterday" })
        .success,
    ).toBe(false);
    expect(
      parse({ number: "+447700900123", direction: "in", answered: true, endedAt: 1.5e9 }).success,
    ).toBe(true);
  });

  test("outcome: a real conversation, or nobody got through", () => {
    expect(callOutcome({ durationSec: 125 })).toBe("reached");
    expect(callOutcome({ durationSec: 15 })).toBe("reached");
    expect(callOutcome({ durationSec: 8 })).toBe("no_answer");
    expect(callOutcome({ durationSec: 0 })).toBe("no_answer");
    expect(callOutcome({ missed: true, durationSec: 40 })).toBe("no_answer");
    expect(callOutcome({ answered: true })).toBe("reached");
    expect(callOutcome({ answered: false })).toBe("no_answer");
  });
});
