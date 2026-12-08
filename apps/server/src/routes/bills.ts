import { zValidator } from "@hono/zod-validator";
import {
  BillCreateSchema,
  BillEventPaidSchema,
  BillUpdateSchema,
  customIntervalOk,
  IdParamSchema,
  nextCollectionDate,
  previousAmount,
} from "@pa/shared";
import { eq } from "drizzle-orm";
import { Hono } from "hono";
import { loadHolidaySet } from "../bank-holidays";
import { syncBillEvents, upcomingEvents } from "../bills/sync";
import { bankAccounts, billAmountChanges, billEvents, bills } from "../db/schema";
import { scopedTransaction } from "../db/scoped";
import { type AppEnv, userToday } from "../http";
import { leavingSoon } from "../reminders/bill-reminders";

const notFound = { error: "Bill not found." } as const;
const noAccount = { error: "That account wasn't found. Pick one of yours." } as const;
const badInterval = {
  error: "Custom bills need 'every N months'; other bills don't.",
} as const;

export const billRoutes = new Hono<AppEnv>()
  /** Every bill with its account and next collection, soonest first. */
  .get("/", async (c) => {
    const { scoped } = c.var;
    const [rows, accounts, holidays, today, history] = await Promise.all([
      scoped.findMany(bills),
      scoped.findMany(bankAccounts),
      loadHolidaySet(scoped.db),
      userToday(c),
      scoped.findMany(billAmountChanges),
    ]);
    const accountName = new Map(accounts.map((a) => [a.id, a.name]));
    const list = rows.map((b) => ({
      ...b,
      accountName: accountName.get(b.accountId) ?? "",
      next: nextCollectionDate(b, holidays, today),
      /** Set when the amount changed recently: the amount before. */
      previousAmountPence: previousAmount(
        history.filter((h) => h.billId === b.id),
        c.var.now,
      ),
    }));
    // Bills with a next date first (soonest first), then paused ones by name.
    list.sort(
      (a, b) =>
        (a.next?.dueOn ?? "9999").localeCompare(b.next?.dueOn ?? "9999") ||
        a.name.localeCompare(b.name),
    );
    return c.json({ today, bills: list });
  })

  /** For the Today screen: what leaves in the next 7 days, plus unpaid bills you pay yourself. */
  .get("/upcoming", async (c) => {
    const today = await userToday(c);
    return c.json({ today, events: await leavingSoon(c.var.scoped, today, 7, c.var.now) });
  })

  /** Mark one collection of a bill you pay yourself as paid (stops its reminders), or undo. */
  .post(
    "/events/:id/paid",
    zValidator("param", IdParamSchema),
    zValidator("json", BillEventPaidSchema),
    async (c) => {
      const { id } = c.req.valid("param");
      const { paid } = c.req.valid("json");
      const [row] = await c.var.scoped.update(
        billEvents,
        paid ? { status: "paid", paidAt: new Date() } : { status: "upcoming", paidAt: null },
        eq(billEvents.id, id),
      );
      if (!row) return c.json({ error: "That collection wasn't found." }, 404);
      return c.json(row);
    },
  )

  .post("/", zValidator("json", BillCreateSchema), async (c) => {
    const input = c.req.valid("json");
    const { scoped } = c.var;
    const account = await scoped.findOne(bankAccounts, eq(bankAccounts.id, input.accountId));
    if (!account) return c.json(noAccount, 404);
    const [holidays, today] = await Promise.all([loadHolidaySet(scoped.db), userToday(c)]);

    const bill = await scopedTransaction(scoped, async (tx) => {
      const [row] = await tx.insert(bills, {
        ...input,
        intervalMonths: input.intervalMonths ?? null,
      });
      if (!row) throw new Error("Bill insert returned nothing");
      await tx.insert(billAmountChanges, { billId: row.id, amountPence: row.amountPence });
      await syncBillEvents(tx, row, holidays, today);
      return row;
    });
    return c.json(bill, 201);
  })

  /** One bill with its account, the next 12 months of collections and its amount history. */
  .get("/:id", zValidator("param", IdParamSchema), async (c) => {
    const { id } = c.req.valid("param");
    const { scoped } = c.var;
    const bill = await scoped.findOne(bills, eq(bills.id, id));
    if (!bill) return c.json(notFound, 404);
    const [account, holidays, today, history] = await Promise.all([
      scoped.findOne(bankAccounts, eq(bankAccounts.id, bill.accountId)),
      loadHolidaySet(scoped.db),
      userToday(c),
      scoped.findMany(billAmountChanges, eq(billAmountChanges.billId, id)),
    ]);
    // Top up the 12-month window as time passes (the scheduler takes this over in Stage 6).
    await scopedTransaction(scoped, (tx) => syncBillEvents(tx, bill, holidays, today));
    const events = await upcomingEvents(scoped, id, today);
    history.sort((a, b) => b.changedAt.getTime() - a.changedAt.getTime());
    return c.json({ today, bill, account: account ?? null, events, amountHistory: history });
  })

  .patch(
    "/:id",
    zValidator("param", IdParamSchema),
    zValidator("json", BillUpdateSchema),
    async (c) => {
      const { id } = c.req.valid("param");
      const patch = c.req.valid("json");
      const { scoped } = c.var;
      const before = await scoped.findOne(bills, eq(bills.id, id));
      if (!before) return c.json(notFound, 404);
      if (patch.accountId && patch.accountId !== before.accountId) {
        const account = await scoped.findOne(bankAccounts, eq(bankAccounts.id, patch.accountId));
        if (!account) return c.json(noAccount, 404);
      }
      // Switching away from custom clears the interval.
      if (patch.frequency && patch.frequency !== "custom" && patch.intervalMonths === undefined) {
        patch.intervalMonths = null;
      }
      if (!customIntervalOk({ ...before, ...patch })) return c.json(badInterval, 400);

      const [holidays, today] = await Promise.all([loadHolidaySet(scoped.db), userToday(c)]);
      const bill = await scopedTransaction(scoped, async (tx) => {
        const [row] = await tx.update(bills, patch, eq(bills.id, id));
        if (!row) throw new Error("Bill update returned nothing");
        if (row.amountPence !== before.amountPence) {
          await tx.insert(billAmountChanges, { billId: id, amountPence: row.amountPence });
        }
        await syncBillEvents(tx, row, holidays, today);
        return row;
      });
      return c.json(bill);
    },
  )

  .delete("/:id", zValidator("param", IdParamSchema), async (c) => {
    const { id } = c.req.valid("param");
    // Events and amount history go with it (on delete cascade).
    const [row] = await c.var.scoped.delete(bills, eq(bills.id, id));
    if (!row) return c.json(notFound, 404);
    return c.json({ ok: true });
  });
