import { zValidator } from "@hono/zod-validator";
import { PaydayCoverSchema, payPeriodStarting } from "@pa/shared";
import { eq } from "drizzle-orm";
import { Hono } from "hono";
import { z } from "zod";
import { loadHolidaySet } from "../bank-holidays";
import { paydayPlan, paydayRuleFor, periodFor, setCovered } from "../bills/payday";
import { bankAccounts } from "../db/schema";
import { scopedTransaction } from "../db/scoped";
import { type AppEnv, userToday } from "../http";

export const paydayRoutes = new Hono<AppEnv>()
  /** The payday plan for this pay period, or the next one. */
  .get(
    "/",
    zValidator("query", z.object({ which: z.enum(["current", "next"]).default("current") })),
    async (c) => {
      const { scoped } = c.var;
      const [holidays, today, rule] = await Promise.all([
        loadHolidaySet(scoped.db),
        userToday(c),
        paydayRuleFor(scoped),
      ]);
      const period = await periodFor(scoped, holidays, today, c.req.valid("query").which);
      return c.json({ today, rule, ...(await paydayPlan(scoped, period)) });
    },
  )
  /** Tick or untick an account as covered for a pay period. */
  .post("/cover", zValidator("json", PaydayCoverSchema), async (c) => {
    const { accountId, periodStart, covered } = c.req.valid("json");
    const { scoped } = c.var;
    const account = await scoped.findOne(bankAccounts, eq(bankAccounts.id, accountId));
    if (!account) return c.json({ error: "Account not found." }, 404);
    const [holidays, rule] = await Promise.all([loadHolidaySet(scoped.db), paydayRuleFor(scoped)]);
    const period = payPeriodStarting(rule, holidays, periodStart);
    if (!period) return c.json({ error: "That date isn't one of your paydays." }, 400);
    await scopedTransaction(scoped, (tx) => setCovered(tx, accountId, period, covered));
    return c.json({ ok: true });
  });
