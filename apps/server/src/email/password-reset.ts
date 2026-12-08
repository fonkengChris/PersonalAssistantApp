import { APP_NAME } from "@pa/shared";
import type { EmailMessage } from "./mailer";

const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** The "reset your password" email. The link works once, for an hour. */
export function passwordResetEmail(to: { email: string; name: string }, url: string): EmailMessage {
  const first = to.name.trim().split(/\s+/)[0] || "there";
  const text = [
    `Hi ${first},`,
    "",
    `Someone (hopefully you) asked to reset the password for your ${APP_NAME} account.`,
    "Open this link to choose a new one. It works once, within the next hour:",
    "",
    url,
    "",
    "If it wasn't you, you can ignore this email: your password stays as it is.",
  ].join("\n");
  const html = `<!doctype html><html><body style="font-family:system-ui,sans-serif;line-height:1.5;color:#111">
<p>Hi ${escapeHtml(first)},</p>
<p>Someone (hopefully you) asked to reset the password for your ${escapeHtml(APP_NAME)} account.</p>
<p><a href="${escapeHtml(url)}" style="display:inline-block;background:#111;color:#fff;padding:10px 16px;border-radius:8px;text-decoration:none">Choose a new password</a></p>
<p style="color:#555;font-size:14px">The link works once, within the next hour. If it wasn't you, you can ignore this email: your password stays as it is.</p>
</body></html>`;
  return { to: to.email, subject: `Reset your ${APP_NAME} password`, text, html };
}
