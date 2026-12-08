import { zValidator } from "@hono/zod-validator";
import { CallEndedSchema, callOutcome, DEFAULTS, normalisePhone, WEBHOOK } from "@pa/shared";
import { eq, isNull, or } from "drizzle-orm";
import { Hono } from "hono";
import { createMiddleware } from "hono/factory";
import { findSameCall, logContact } from "../contacts/log";
import type { Executor } from "../db/client";
import { people } from "../db/schema";
import { forUser, type Scoped, scopedTransaction, userIdForWebhookToken } from "../db/scoped";
import { createRateLimiter } from "../rate-limit";
import { bearerToken, hashWebhookToken } from "../webhook-token";

const DAY = 86_400_000;

type HookEnv = { Variables: { scoped: Scoped; now: Date } };

/**
 * Automatic call logging (Stage 16): POST /api/hooks/call-ended from Tasker or MacroDroid on
 * your phone, with `Authorization: Bearer <your token>`. No session: the per-user token is the
 * only key (rule 8), and requests are rate limited.
 */
export function hookRoutes(db: Executor, clock: () => Date) {
  // Per token: a phone posts once a call. Wrong tokens: few tries per address.
  const perToken = createRateLimiter({ limit: 30, windowMs: 60_000 });
  const badTries = createRateLimiter({ limit: 10, windowMs: 10 * 60_000 });

  const requireToken = createMiddleware<HookEnv>(async (c, next) => {
    const now = clock();
    const ip = c.req.header("x-forwarded-for")?.split(",")[0]?.trim() || "direct";
    const token = bearerToken(c.req.header("authorization"));
    const userId = token ? await userIdForWebhookToken(db, hashWebhookToken(token)) : null;
    if (!userId) {
      if (!badTries.allow(ip, now.getTime())) {
        return c.json({ error: "Too many tries. Wait a few minutes." }, 429);
      }
      return c.json({ error: "That token isn't right. Copy it again from Settings." }, 401);
    }
    if (!perToken.allow(userId, now.getTime())) {
      return c.json({ error: "Too many calls logged at once. Wait a minute." }, 429);
    }
    c.set("scoped", forUser(db, userId));
    c.set("now", now);
    await next();
  });

  return new Hono<HookEnv>().post(
    "/call-ended",
    requireToken,
    zValidator("json", CallEndedSchema, (result, c) => {
      if (!result.success) {
        const issue = result.error.issues[0];
        return c.json(
          { error: `${issue?.path.join(".") || "body"}: ${issue?.message ?? "not valid"}` },
          400,
        );
      }
    }),
    async (c) => {
      const call = c.req.valid("json");
      const { scoped, now } = c.var;
      const at = call.endedAt ?? now;
      if (at.getTime() > now.getTime() + 5 * 60_000) {
        return c.json({ error: "endedAt is in the future. Is the phone's clock right?" }, 400);
      }
      if (at.getTime() < now.getTime() - WEBHOOK.maxAgeDays * DAY) {
        return c.json({ error: `Calls older than ${WEBHOOK.maxAgeDays} days aren't logged.` }, 400);
      }

      // Numbers nobody in the app has are ignored, and nothing about them is kept.
      const number = normalisePhone(call.number, DEFAULTS.phoneCountry);
      const [person] = number
        ? await scoped.findMany(
            people,
            isNull(people.archivedAt),
            or(eq(people.phoneE164, number), eq(people.whatsappE164, number)),
          )
        : [];
      if (!person) return c.json({ logged: false, reason: "not-in-app" as const });

      const outcome = callOutcome(call);
      const durationSec = call.durationSec ?? null;
      const result = await scopedTransaction(scoped, async (tx) => {
        const same = await findSameCall(tx, person.id, call.direction, at, durationSec);
        if (same) return null;
        const fresh = await tx.findOne(people, eq(people.id, person.id));
        return logContact(
          tx,
          fresh ?? person,
          {
            type: "call",
            channel: call.channel,
            direction: call.direction,
            outcome,
            durationSec,
            at,
            source: "tasker",
          },
          now,
        );
      });
      if (!result) return c.json({ logged: false, reason: "already-logged" as const });
      return c.json({ logged: true, outcome, contactId: result.contact.id }, 201);
    },
  );
}
