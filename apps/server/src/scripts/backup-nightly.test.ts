import { describe, expect, test } from "bun:test";
import { backupTime, keysToPrune } from "./backup-nightly";

const key = (day: number) => `pa/pa-202612${String(day).padStart(2, "0")}T023000Z.dump.gpg`;

describe("backupTime", () => {
  test("reads the UTC time from the file name", () => {
    expect(backupTime("pa/pa-20261209T023015Z.dump.gpg")?.toISOString()).toBe(
      "2026-12-09T02:30:15.000Z",
    );
  });

  test("ignores files that aren't backups", () => {
    expect(backupTime("pa/notes.txt")).toBeNull();
    expect(backupTime("pa/pa-20261209T023015Z.dump.gpg.partial")).toBeNull();
  });
});

describe("keysToPrune", () => {
  const now = new Date("2026-12-31T03:00:00Z");

  test("deletes backups older than the retention period", () => {
    const keys = [1, 2, 3, 10, 20, 30].map(key);
    expect(keysToPrune(keys, now, 20, 2).sort()).toEqual([1, 2, 3, 10].map(key));
  });

  test("always keeps the newest few, however old", () => {
    const keys = [1, 2, 3].map(key);
    expect(keysToPrune(keys, now, 7, 2)).toEqual([key(1)]);
  });

  test("never touches other files", () => {
    expect(keysToPrune(["pa/readme.txt", key(1), key(2)], now, 7, 1)).toEqual([key(1)]);
  });
});
