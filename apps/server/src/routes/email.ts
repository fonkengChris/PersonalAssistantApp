import { Hono } from "hono";
import type { Executor } from "../db/client";
import { userSettings } from "../db/schema";
import { forUser } from "../db/scoped";
import { verifyUnsubscribeToken } from "../email/unsubscribe";
import type { AppEnv } from "../http";
import { type DigestDeps, sendDigest } from "../reminders/weekly-digest";

export type EmailDeps = {
  /** Null when email is off (no RESEND_API_KEY). */
  digest: DigestDeps | null;
  /** Signs unsubscribe links (the auth secret). */
  secret: string;
};

/** A plain, calm page for the unsubscribe flow (no app shell: it's opened from an email). */
const page = (title: string, body: string) =>
  `<!doctype html><html lang="en-GB"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${title}</title>
<style>body{font-family:system-ui,sans-serif;max-width:28rem;margin:4rem auto;padding:0 1rem;color:#18181b;line-height:1.5}button{font:inherit;padding:.6rem 1rem;border-radius:.5rem;border:1px solid #d4d4d8;background:#18181b;color:#fff;cursor:pointer}a{color:inherit}</style>
</head><body><h1 style="font-size:1.4rem">${title}</h1>${body}</body></html>`;

const escapeAttr = (s: string) => s.replace(/[&"<>]/g, (ch) => `&#${ch.charCodeAt(0)};`);

/**
 * Public: unsubscribe links from the email. GET only shows a confirm button (mail scanners
 * open links, and mustn't unsubscribe anyone); POST does it, which is also what one-click
 * List-Unsubscribe sends.
 */
export function publicEmailRoutes(db: Executor, email: EmailDeps | null) {
  const check = (u?: string, t?: string) =>
    !!email && !!u && !!t && verifyUnsubscribeToken(email.secret, u, t);
  const invalid = page(
    "That link didn't work",
    "<p>It may have been cut short. You can switch the weekly email off in the app, under Settings.</p>",
  );

  return new Hono()
    .get("/unsubscribe", (c) => {
      const { u, t } = c.req.query();
      if (!check(u, t)) return c.html(invalid, 400);
      return c.html(
        page(
          "Stop the weekly email?",
          `<p>You'll stop getting the Sunday summary of the week's bills. Notifications aren't affected.</p>
<form method="post"><input type="hidden" name="u" value="${escapeAttr(u ?? "")}"><input type="hidden" name="t" value="${escapeAttr(t ?? "")}"><button type="submit">Unsubscribe</button></form>`,
        ),
      );
    })
    .post("/unsubscribe", async (c) => {
      // One-click posts carry u and t in the URL; the confirm form posts them in the body.
      const form = await c.req.parseBody().catch(() => ({}) as Record<string, unknown>);
      const u = c.req.query("u") ?? (typeof form.u === "string" ? form.u : undefined);
      const t = c.req.query("t") ?? (typeof form.t === "string" ? form.t : undefined);
      if (!u || !t || !check(u, t)) return c.html(invalid, 400);
      await forUser(db, u).update(userSettings, { weeklyEmail: false });
      return c.html(
        page(
          "You're unsubscribed",
          "<p>No more weekly emails. If you change your mind, switch it back on in the app, under Settings.</p>",
        ),
      );
    });
}

/** Signed in: whether email is on, and "send this week's email to me now". */
export function emailRoutes(email: EmailDeps | null) {
  return new Hono<AppEnv>()
    .get("/", (c) => c.json({ enabled: !!email?.digest }))
    .post("/digest", async (c) => {
      if (!email?.digest) {
        return c.json({ error: "Email isn't set up on the server yet." }, 503);
      }
      const data = await sendDigest(c.var.scoped.db, email.digest, c.var.user.id, c.var.now);
      return c.json({ ok: true, bills: data.bills.length, payday: data.payday?.on ?? null });
    });
}
