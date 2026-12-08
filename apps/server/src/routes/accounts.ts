import { zValidator } from "@hono/zod-validator";
import { AccountCreateSchema, AccountUpdateSchema, IdParamSchema } from "@pa/shared";
import { eq } from "drizzle-orm";
import { Hono } from "hono";
import { bankAccounts, bills } from "../db/schema";
import { type AppEnv, isUniqueViolation } from "../http";

const taken = "You already have an account with that name.";

/** Bank accounts: names only, never numbers or card details (rule 9). */
export const accountRoutes = new Hono<AppEnv>()
  .get("/", async (c) => {
    const rows = await c.var.scoped.findMany(bankAccounts);
    rows.sort((a, b) => a.name.localeCompare(b.name));
    return c.json(rows);
  })
  .post("/", zValidator("json", AccountCreateSchema), async (c) => {
    try {
      const [row] = await c.var.scoped.insert(bankAccounts, c.req.valid("json"));
      return c.json(row, 201);
    } catch (err) {
      if (isUniqueViolation(err)) return c.json({ error: taken }, 409);
      throw err;
    }
  })
  .patch(
    "/:id",
    zValidator("param", IdParamSchema),
    zValidator("json", AccountUpdateSchema),
    async (c) => {
      const { id } = c.req.valid("param");
      try {
        const [row] = await c.var.scoped.update(
          bankAccounts,
          c.req.valid("json"),
          eq(bankAccounts.id, id),
        );
        if (!row) return c.json({ error: "Account not found." }, 404);
        return c.json(row);
      } catch (err) {
        if (isUniqueViolation(err)) return c.json({ error: taken }, 409);
        throw err;
      }
    },
  )
  .delete("/:id", zValidator("param", IdParamSchema), async (c) => {
    const { id } = c.req.valid("param");
    const account = await c.var.scoped.findOne(bankAccounts, eq(bankAccounts.id, id));
    if (!account) return c.json({ error: "Account not found." }, 404);
    const inUse = await c.var.scoped.findOne(bills, eq(bills.accountId, id));
    if (inUse) {
      return c.json(
        { error: "Some bills still come from this account. Move or remove them first." },
        409,
      );
    }
    await c.var.scoped.delete(bankAccounts, eq(bankAccounts.id, id));
    return c.json({ ok: true });
  });
