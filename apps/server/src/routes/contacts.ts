import { zValidator } from "@hono/zod-validator";
import { IdParamSchema } from "@pa/shared";
import { and, eq, gt } from "drizzle-orm";
import { Hono } from "hono";
import { contacts, followUps, people } from "../db/schema";
import { scopedTransaction } from "../db/scoped";
import type { AppEnv } from "../http";
import { reopenForContact } from "../planner/week";

export const contactRoutes = new Hono<AppEnv>()
  /**
   * Remove a logged contact. When it's the person's latest, their clock and "last spoke"
   * go back to how they were before it (an undo); older entries just leave the history.
   */
  .delete("/:id", zValidator("param", IdParamSchema), async (c) => {
    const { id } = c.req.valid("param");
    const restored = await scopedTransaction(c.var.scoped, async (tx) => {
      const contact = await tx.findOne(contacts, eq(contacts.id, id));
      if (!contact) return undefined;
      // Plan items it marked done are planned again; a retry it planned goes.
      await reopenForContact(tx, id);
      // Follow-ups ticked off with it re-open; ones noted while logging it go.
      await tx.update(
        followUps,
        { doneAt: null, doneContactId: null },
        eq(followUps.doneContactId, id),
      );
      await tx.delete(followUps, eq(followUps.sourceContactId, id));
      await tx.delete(contacts, eq(contacts.id, id));
      const later = await tx.findOne(
        contacts,
        and(eq(contacts.personId, contact.personId), gt(contacts.createdAt, contact.createdAt)),
      );
      if (later || !contact.clockBefore) return false;
      await tx.update(
        people,
        { clockStartedAt: contact.clockBefore, lastContactAt: contact.lastContactBefore },
        eq(people.id, contact.personId),
      );
      return true;
    });
    if (restored === undefined) return c.json({ error: "That entry wasn't found." }, 404);
    return c.json({ ok: true, restored });
  });
