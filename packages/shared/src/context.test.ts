import { describe, expect, test } from "bun:test";
import {
  firstName,
  lastTimeLine,
  MESSAGE_TEMPLATES,
  messageLink,
  monthlySummary,
  occasionPhrase,
  occasionReminder,
  previousMonth,
  type ShortfallItem,
  shorten,
  shortfall,
  upcomingOccasions,
  whenPhrase,
} from "./context";
import { addDays } from "./dates";

const TODAY = "2026-12-08"; // a Tuesday

describe("occasions", () => {
  const kofi = { birthMonth: 12, birthDay: 11, birthYear: 1986 };

  test("found up to three days ahead, with the age they turn", () => {
    expect(upcomingOccasions(kofi, TODAY)).toEqual([
      { kind: "birthday", on: "2026-12-11", daysAway: 3, turning: 40 },
    ]);
    expect(upcomingOccasions(kofi, "2026-12-07")).toEqual([]);
    expect(upcomingOccasions({ birthMonth: 12, birthDay: 8 }, TODAY)).toEqual([
      { kind: "birthday", on: TODAY, daysAway: 0, turning: null },
    ]);
  });

  test("soonest first, and over the new year", () => {
    const both = { birthMonth: 1, birthDay: 2, anniversaryMonth: 12, anniversaryDay: 31 };
    expect(upcomingOccasions(both, "2026-12-30").map((o) => [o.kind, o.on])).toEqual([
      ["anniversary", "2026-12-31"],
      ["birthday", "2027-01-02"],
    ]);
  });

  test("when phrases", () => {
    expect(whenPhrase(0, TODAY)).toBe("today");
    expect(whenPhrase(1, addDays(TODAY, 1))).toBe("tomorrow");
    expect(whenPhrase(3, "2026-12-11")).toBe("on Friday");
    expect(whenPhrase(10, "2026-12-18")).toBe("on 18 December");
  });

  test("a birthday a few days early, then on the day", () => {
    const [early] = upcomingOccasions(kofi, TODAY);
    expect(early && occasionReminder("Kofi Mensah", early)).toEqual({
      title: "Kofi Mensah's birthday is on Friday",
      body: "Kofi turns 40. A good moment to plan a call or a card.",
    });
    const [day] = upcomingOccasions(kofi, "2026-12-11");
    expect(day && occasionReminder("Kofi Mensah", day)).toEqual({
      title: "It's Kofi Mensah's birthday today",
      body: "Kofi turns 40 today. They'd love to hear from you.",
    });
    expect(day && occasionPhrase(day)).toBe("It's their birthday today");
  });

  test("anniversaries", () => {
    const p = { anniversaryMonth: 12, anniversaryDay: 9 };
    const [o] = upcomingOccasions(p, TODAY);
    expect(o && occasionReminder("Mum", o).title).toBe("Mum's anniversary is tomorrow");
    expect(o && occasionPhrase(o)).toBe("Their anniversary is tomorrow");
    const [d] = upcomingOccasions(p, "2026-12-09");
    expect(d && occasionReminder("Mum", d)).toEqual({
      title: "It's Mum's anniversary today",
      body: "A warm message would be lovely.",
    });
  });
});

describe("messages", () => {
  test("templates use the first name", () => {
    expect(firstName("  Ama Owusu ")).toBe("Ama");
    expect(MESSAGE_TEMPLATES.triedToCall("Ama Owusu")).toMatch(/^Hi Ama, I tried to call\./);
    expect(MESSAGE_TEMPLATES.birthday("Ama Owusu")).toBe(
      "Happy birthday, Ama! I hope you have a lovely day.",
    );
    expect(MESSAGE_TEMPLATES.anniversary("Mum")).toMatch(/^Happy anniversary, Mum!/);
  });

  test("links prefer WhatsApp, then SMS", () => {
    expect(
      messageLink({ phoneE164: "+447700900123", whatsappE164: "+233241234567" }, "Hi there"),
    ).toBe("https://wa.me/233241234567?text=Hi%20there");
    expect(messageLink({ phoneE164: "+447700900123", whatsappE164: null }, "Hi!")).toBe(
      "sms:+447700900123?body=Hi!",
    );
    expect(messageLink({ phoneE164: null, whatsappE164: null }, "Hi")).toBeNull();
  });

  test("last time is shortened at a word", () => {
    expect(lastTimeLine("The garden")).toBe("Last time: The garden");
    expect(shorten("one two three four five", 12)).toBe("one two…");
    expect(shorten("abcdefghijklmnop", 8)).toBe("abcdefg…");
  });
});

describe("shortfall", () => {
  const item = (daysAgo: number, status: ShortfallItem["status"], extra = {}): ShortfallItem => ({
    occursOn: addDays(TODAY, -daysAgo),
    status,
    original: true,
    noAnswer: false,
    ...extra,
  });

  test("repeated skips over two weeks bring it back", () => {
    const items = [
      item(12, "skipped"),
      item(10, "skipped"),
      item(9, "done"),
      item(5, "skipped"),
      item(3, "skipped"),
      item(2, "done"),
      item(1, "done"),
    ];
    expect(shortfall(items, TODAY)).toEqual({ planned: 7, missed: 4 });
  });

  test("one bad week, unanswered calls, or a few slips don't count", () => {
    const oneWeek = [1, 2, 3, 4].map((d) => item(d, "skipped"));
    expect(shortfall([...oneWeek, item(10, "done"), item(11, "done")], TODAY)).toBeNull();
    const unanswered = [2, 3, 10, 11].map((d) => item(d, "skipped", { noAnswer: true }));
    expect(shortfall([...unanswered, item(4, "done")], TODAY)).toBeNull();
    const few = [
      item(2, "skipped"),
      item(10, "skipped"),
      ...[1, 3, 4, 5, 6, 8, 9].map((d) => item(d, "done")),
    ];
    expect(shortfall(few, TODAY)).toBeNull();
    expect(shortfall([item(20, "skipped")], TODAY)).toBeNull();
  });
});

describe("monthly summary", () => {
  test("the month before, across the new year", () => {
    expect(previousMonth("2026-12-01")).toEqual({
      start: "2026-11-01",
      end: "2026-12-01",
      name: "November",
    });
    expect(previousMonth("2027-01-02").start).toBe("2026-12-01");
  });

  test("warm wording, and nothing when it was nobody", () => {
    expect(monthlySummary(9, "November")?.body).toBe(
      "You spoke to 9 of your people in November. Lovely to look back on.",
    );
    expect(monthlySummary(1, "November")?.title).toBe("Your November");
    expect(monthlySummary(0, "November")).toBeNull();
  });
});
