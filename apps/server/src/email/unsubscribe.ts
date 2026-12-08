import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * Unsubscribe links work without signing in, so they carry a signature: an HMAC of the user id
 * with the server secret. A link can only switch off its own user's weekly email.
 */
export function unsubscribeToken(secret: string, userId: string): string {
  return createHmac("sha256", secret).update(`unsubscribe:${userId}`).digest("base64url");
}

export function verifyUnsubscribeToken(secret: string, userId: string, token: string): boolean {
  const expected = Buffer.from(unsubscribeToken(secret, userId));
  const given = Buffer.from(token);
  return expected.length === given.length && timingSafeEqual(expected, given);
}

export function unsubscribeUrl(appUrl: string, secret: string, userId: string): string {
  const url = new URL("/api/email/unsubscribe", appUrl);
  url.searchParams.set("u", userId);
  url.searchParams.set("t", unsubscribeToken(secret, userId));
  return url.toString();
}
