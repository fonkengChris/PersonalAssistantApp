import { APP_NAME } from "@pa/shared";
import type { EmailMessage } from "./mailer";

const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** The "you've been added, choose your password" email. The link works once, for a week. */
export function welcomeEmail(to: { email: string; name: string }, url: string): EmailMessage {
  const first = to.name.trim().split(/\s+/)[0] || "there";
  const text = [
    `Hi ${first},`,
    "",
    `You've been given an account on ${APP_NAME}, a quiet helper for keeping in touch with the people you love and keeping bills on track.`,
    "Open this link to choose your password. It works once, within the next week:",
    "",
    url,
    "",
    "If you weren't expecting this, you can ignore it.",
  ].join("\n");
  const html = `<!doctype html><html><body style="font-family:system-ui,sans-serif;line-height:1.5;color:#111">
<p>Hi ${escapeHtml(first)},</p>
<p>You've been given an account on ${escapeHtml(APP_NAME)}, a quiet helper for keeping in touch with the people you love and keeping bills on track.</p>
<p><a href="${escapeHtml(url)}" style="display:inline-block;background:#111;color:#fff;padding:10px 16px;border-radius:8px;text-decoration:none">Choose your password</a></p>
<p style="color:#555;font-size:14px">The link works once, within the next week. If you weren't expecting this, you can ignore it.</p>
</body></html>`;
  return { to: to.email, subject: `Your ${APP_NAME} account is ready`, text, html };
}
