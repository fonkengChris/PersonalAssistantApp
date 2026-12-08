import { createHash, randomBytes } from "node:crypto";

/**
 * Tasker webhook tokens (rule 8): a long random secret, shown to you once. Only its SHA-256
 * hash is stored, so a database leak doesn't hand out the ability to log calls.
 */
export function generateWebhookToken(): string {
  return `pa_wh_${randomBytes(32).toString("base64url")}`;
}

export function hashWebhookToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

/** The token from an `Authorization: Bearer <token>` header, or null. */
export function bearerToken(header: string | undefined): string | null {
  const match = header?.match(/^Bearer\s+(\S+)\s*$/i);
  return match?.[1] ?? null;
}
