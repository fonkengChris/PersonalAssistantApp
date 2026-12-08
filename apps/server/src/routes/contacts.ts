import { zValidator } from "@hono/zod-validator";
import { IdParamSchema } from "@pa/shared";
import { eq } from "drizzle-orm";
import { Hono } from "hono";
import { undoContact } from "../contacts/log";
import { contacts } from "../db/schema";
import { scopedTransaction } from "../db/scoped";
import type { AppEnv } from "../http";

export const contactRoutes = new Hono<AppEnv>()
  /**
   * Remove a logged contact. When it's the person's latest, their clock and "last spoke"
   * go back to how they were before it (an undo); older entries just leave the history.
   */
  .delete("/:id", zValidator("param", IdParamSchema), async (c) => {
    const { id } = c.req.valid("param");
    const restored = await scopedTransaction(c.var.scoped, async (tx) => {
      const contact = await tx.findOne(contacts, eq(contacts.id, id));
      return contact ? undoContact(tx, contact) : undefined;
    });
    if (restored === undefined) return c.json({ error: "That entry wasn't found." }, 404);
    return c.json({ ok: true, restored });
  });
