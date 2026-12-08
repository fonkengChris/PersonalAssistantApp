import { type ContactMode, DEFAULT_CIRCLES, DEFAULTS, localToday } from "@pa/shared";
import { eq } from "drizzle-orm";
import { ensureBankHolidays, loadHolidaySet } from "../bank-holidays";
import { syncBillEvents } from "../bills/sync";
import { createDb } from "./client";
import {
  bankAccounts,
  billAmountChanges,
  bills,
  circles,
  contacts,
  followUps,
  people,
  timeSlots,
  user,
  userSettings,
} from "./schema";
import { forUser } from "./scoped";

/** Fake data for local development. Re-running replaces the seed user and everything they own. */
export const SEED_USER = { id: "seed-user", name: "Dev User", email: "dev@example.com" };

const DAY_MS = 24 * 60 * 60 * 1000;

// Ofcom's drama range (+44 7700 900000-900999) is reserved for fiction, so these never ring anyone.
const fakePhone = (n: number) => `+447700900${String(n).padStart(3, "0")}`;

type SeedPerson = { name: string; circle: string; timeZone: string; notes?: string };

const SEED_PEOPLE: SeedPerson[] = [
  { name: "Mum", circle: "Inner", timeZone: "Africa/Douala" },
  { name: "Dad", circle: "Inner", timeZone: "Africa/Douala", notes: "Knee operation last week" },
  { name: "Ama (sister)", circle: "Inner", timeZone: "Europe/London" },
  { name: "Kofi (brother)", circle: "Inner", timeZone: "America/Toronto" },
  { name: "Grandma Esther", circle: "Inner", timeZone: "Africa/Douala" },
  { name: "Sam", circle: "Inner", timeZone: "Europe/London" },
  { name: "Aunt Grace", circle: "Close", timeZone: "Africa/Lagos" },
  { name: "Uncle Joseph", circle: "Close", timeZone: "America/New_York" },
  { name: "Priya", circle: "Close", timeZone: "Europe/London" },
  { name: "Tom", circle: "Close", timeZone: "Australia/Sydney" },
  { name: "Lena", circle: "Close", timeZone: "Europe/Berlin" },
  { name: "Marcus", circle: "Close", timeZone: "Europe/London" },
  { name: "Cousin Bri", circle: "Close", timeZone: "America/Los_Angeles" },
  { name: "Old flatmate Jo", circle: "Wider", timeZone: "Europe/London" },
  { name: "Daniel", circle: "Wider", timeZone: "Asia/Dubai" },
  { name: "Fatima", circle: "Wider", timeZone: "Europe/Paris" },
  { name: "Chen", circle: "Wider", timeZone: "Asia/Singapore" },
  { name: "Rosa", circle: "Wider", timeZone: "Europe/Madrid" },
  { name: "Ifeoma", circle: "Wider", timeZone: "Africa/Lagos" },
  { name: "Mr Okafor (mentor)", circle: "Keep in touch", timeZone: "Europe/London" },
  { name: "Hannah", circle: "Keep in touch", timeZone: "Europe/Dublin" },
  { name: "Ben", circle: "Keep in touch", timeZone: "America/Chicago" },
  { name: "Sofia", circle: "Keep in touch", timeZone: "Europe/Rome" },
  { name: "Yusuf", circle: "Keep in touch", timeZone: "Europe/Istanbul" },
];

export async function seed(connectionString: string, now = new Date()) {
  const { db, pool } = createDb(connectionString);
  try {
    await ensureBankHolidays(db); // network; warns and carries on when offline
    const holidays = await loadHolidaySet(db);
    await db.transaction(async (tx) => {
      await tx.delete(user).where(eq(user.id, SEED_USER.id)); // cascades to all their rows
      await tx.insert(user).values({ ...SEED_USER, emailVerified: true });
      await tx.insert(userSettings).values({ userId: SEED_USER.id });

      const circleRows = await tx
        .insert(circles)
        .values(DEFAULT_CIRCLES.map((c, i) => ({ ...c, userId: SEED_USER.id, sortOrder: i })))
        .returning();
      const circleByName = new Map(circleRows.map((c) => [c.name, c]));

      const personRows = await tx
        .insert(people)
        .values(
          SEED_PEOPLE.map((p, i) => {
            const circle = circleByName.get(p.circle);
            if (!circle) throw new Error(`Unknown circle ${p.circle}`);
            // Staggered start: spread clocks across the rhythm so people don't all fall due at once.
            const fraction = (i * 0.37) % 1.2;
            return {
              userId: SEED_USER.id,
              circleId: circle.id,
              name: p.name,
              phoneE164: fakePhone(100 + i),
              whatsappE164: fakePhone(100 + i),
              timeZone: p.timeZone,
              rhythmDays: circle.defaultRhythmDays,
              mode: circle.defaultMode as ContactMode,
              notes: p.notes ?? null,
              clockStartedAt: new Date(
                now.getTime() - fraction * circle.defaultRhythmDays * DAY_MS,
              ),
              birthMonth: i % 5 === 0 ? (i % 12) + 1 : null,
              birthDay: i % 5 === 0 ? ((i * 7) % 28) + 1 : null,
            };
          }),
        )
        .returning();

      const mum = personRows[0];
      const dad = personRows[1];
      if (!mum || !dad) throw new Error("Seed people missing");
      await tx.insert(contacts).values([
        {
          userId: SEED_USER.id,
          personId: mum.id,
          type: "call",
          channel: "whatsapp",
          direction: "out",
          outcome: "reached",
          durationSec: 1260,
          note: "Talked about the garden",
          at: new Date(now.getTime() - 3 * DAY_MS),
        },
        {
          userId: SEED_USER.id,
          personId: dad.id,
          type: "text",
          channel: "sms",
          direction: "in",
          outcome: "reached",
          at: new Date(now.getTime() - 1 * DAY_MS),
        },
      ]);
      await tx.insert(followUps).values({
        userId: SEED_USER.id,
        personId: dad.id,
        text: "Ask how the knee is healing",
        dueAfter: new Date(now.getTime() + 5 * DAY_MS).toISOString().slice(0, 10),
      });

      const call: ContactMode[] = ["call"];
      const both: ContactMode[] = ["call", "text"];
      const text: ContactMode[] = ["text"];
      await tx.insert(timeSlots).values([
        ...[1, 2, 3, 4, 5].map((weekday) => ({
          userId: SEED_USER.id,
          weekday,
          startTime: "08:10",
          lengthMin: 20,
          allowedModes: text,
        })),
        ...[2, 4].map((weekday) => ({
          userId: SEED_USER.id,
          weekday,
          startTime: "19:30",
          lengthMin: 30,
          allowedModes: call,
        })),
        { userId: SEED_USER.id, weekday: 7, startTime: "15:00", lengthMin: 90, allowedModes: both },
      ]);

      const [current, joint, savings] = await tx
        .insert(bankAccounts)
        .values([
          { userId: SEED_USER.id, name: "Current account", bank: "Example Bank" },
          { userId: SEED_USER.id, name: "Joint account", bank: "Example Bank" },
          { userId: SEED_USER.id, name: "Bills pot", bank: "Sample Building Society" },
        ])
        .returning();
      if (!current || !joint || !savings) throw new Error("Seed accounts missing");

      const billRows = await tx
        .insert(bills)
        .values([
          {
            userId: SEED_USER.id,
            accountId: joint.id,
            name: "Rent",
            amountPence: 95000,
            frequency: "monthly",
            collectionDay: 1,
            startsOn: "2026-01-01",
            method: "standing_order",
          },
          {
            userId: SEED_USER.id,
            accountId: joint.id,
            name: "Council tax",
            amountPence: 16800,
            frequency: "monthly",
            collectionDay: 15,
            startsOn: "2026-04-15",
          },
          {
            userId: SEED_USER.id,
            accountId: savings.id,
            name: "Energy",
            amountPence: 12000,
            frequency: "monthly",
            collectionDay: 3,
            startsOn: "2026-01-03",
          },
          {
            userId: SEED_USER.id,
            accountId: current.id,
            name: "Phone contract",
            amountPence: 4500,
            frequency: "monthly",
            collectionDay: 14,
            startsOn: "2026-02-14",
          },
          {
            userId: SEED_USER.id,
            accountId: current.id,
            name: "Streaming",
            amountPence: 1099,
            frequency: "monthly",
            collectionDay: 31,
            startsOn: "2026-01-31",
          },
          {
            userId: SEED_USER.id,
            accountId: savings.id,
            name: "Water",
            amountPence: 9450,
            frequency: "quarterly",
            collectionDay: 20,
            startsOn: "2026-01-20",
          },
          {
            userId: SEED_USER.id,
            accountId: current.id,
            name: "Car insurance",
            amountPence: 54300,
            frequency: "annual",
            collectionDay: 9,
            startsOn: "2026-03-09",
            renewalOn: "2027-03-09",
          },
          {
            userId: SEED_USER.id,
            accountId: current.id,
            name: "Gym",
            amountPence: 2999,
            frequency: "monthly",
            collectionDay: 28,
            startsOn: "2026-12-28",
            trialEndsOn: "2026-12-27",
          },
          {
            userId: SEED_USER.id,
            accountId: current.id,
            name: "Boiler cover",
            amountPence: 3600,
            frequency: "custom",
            intervalMonths: 6,
            collectionDay: 5,
            startsOn: "2026-06-05",
            method: "manual",
          },
        ])
        .returning();

      // Amount history starts with each bill's current amount; events cover the next 12 months.
      const scoped = forUser(tx, SEED_USER.id);
      const today = localToday(now, DEFAULTS.timeZone);
      await scoped.insert(
        billAmountChanges,
        billRows.map((b) => ({ billId: b.id, amountPence: b.amountPence })),
      );
      for (const bill of billRows) await syncBillEvents(scoped, bill, holidays, today);
    });
  } finally {
    await pool.end();
  }
}

if (import.meta.main) {
  if (process.env.NODE_ENV === "production")
    throw new Error("Refusing to seed a production database");
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL is not set");
  await seed(url);
  console.log(`Seeded ${SEED_PEOPLE.length} people and 9 bills for ${SEED_USER.email}.`);
}
