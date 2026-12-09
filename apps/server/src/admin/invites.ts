import { randomBytes } from "node:crypto";
import type { Auth } from "../auth";

/** How long a set-password link from an admin works. Longer than a reset (an hour). */
export const INVITE_LINK_DAYS = 7;

/** Where the link lands in the web app: the reset page, worded as a welcome. */
const CALLBACK = "/reset-password?welcome=1";

/**
 * True until the person has chosen a password (or added a passkey). Only then can an admin
 * make them a set-password link: once they've set one, nobody but them can change it.
 */
export async function awaitingPassword(auth: Auth, userId: string): Promise<boolean> {
  const ctx = await auth.$context;
  const accounts = await ctx.internalAdapter.findAccounts(userId);
  if (accounts.length > 0) return false;
  const passkeys = await ctx.adapter.count({
    model: "passkey",
    where: [{ field: "userId", value: userId }],
  });
  return passkeys === 0;
}

/**
 * A one-time link to choose a password. It reuses Better Auth's reset-password token (the same
 * `/api/auth/reset-password/<token>` flow), stored with a week's expiry instead of an hour.
 */
export async function setPasswordLink(auth: Auth, userId: string): Promise<string> {
  const ctx = await auth.$context;
  const token = randomBytes(18).toString("base64url");
  await ctx.internalAdapter.createVerificationValue({
    identifier: `reset-password:${token}`,
    value: userId,
    expiresAt: new Date(Date.now() + INVITE_LINK_DAYS * 86_400_000),
  });
  return `${ctx.baseURL}/reset-password/${token}?callbackURL=${encodeURIComponent(CALLBACK)}`;
}
