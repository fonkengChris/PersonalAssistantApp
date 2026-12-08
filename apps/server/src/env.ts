import { z } from "zod";

const EnvSchema = z
  .object({
    NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
    PORT: z.coerce.number().int().positive().default(3000),
    DATABASE_URL: z.string().min(1, "DATABASE_URL is required (see README: Local database)"),
    /** Signs session cookies. Generate with `openssl rand -base64 32`. */
    BETTER_AUTH_SECRET: z.string().min(32, "BETTER_AUTH_SECRET must be at least 32 characters"),
    /** Public origin the browser uses: the Vite dev server locally, the Render URL in production. */
    BETTER_AUTH_URL: z.url(),
    /**
     * Comma-separated emails allowed to create an account. Empty = anyone can sign up.
     * Set it in production: multi-user sign-up is deferred, but the URL is public.
     */
    SIGNUP_ALLOWLIST: z
      .string()
      .default("")
      .transform((s) =>
        s
          .split(",")
          .map((e) => e.trim().toLowerCase())
          .filter(Boolean),
      ),
    /** Optional: error reporting. Empty = Sentry stays off. */
    SENTRY_DSN: z.string().default(""),
    /** Built web app to serve (production). Empty = API only (development, where Vite serves the app). */
    WEB_DIST_DIR: z.string().default(""),
    /** Set by Render to the deployed commit; tags Sentry events with the release. */
    RENDER_GIT_COMMIT: z.string().default(""),
    /** Web Push keys from `bun run push:keys`. Both empty = push is off (fine for development). */
    VAPID_PUBLIC_KEY: z.string().default(""),
    VAPID_PRIVATE_KEY: z.string().default(""),
    /** Who push services can contact about this sender: `mailto:you@example.com` or an https URL. */
    VAPID_SUBJECT: z.string().default(""),
    /** Resend API key for the weekly email. Empty = email is off. */
    RESEND_API_KEY: z.string().default(""),
    /**
     * Sender. Until your own domain is set up (Stage 18), Resend's test sender only delivers to
     * the email address on your Resend account.
     */
    EMAIL_FROM: z.string().min(3).default("Personal Assistant <onboarding@resend.dev>"),
    /** Runs the reminder scheduler in this process. "off" for a second API-only process. */
    SCHEDULER: z.enum(["on", "off"]).default("on"),
    /** healthchecks.io ping URL for the 5-minute tick: alerts you if reminders stop. Optional. */
    HEALTHCHECKS_PING_URL: z.union([z.literal(""), z.url()]).default(""),
  })
  .refine((e) => e.NODE_ENV !== "production" || e.BETTER_AUTH_URL.startsWith("https://"), {
    path: ["BETTER_AUTH_URL"],
    message: "must be https:// in production",
  })
  .refine((e) => !e.VAPID_PUBLIC_KEY === !e.VAPID_PRIVATE_KEY, {
    path: ["VAPID_PRIVATE_KEY"],
    message: "set both VAPID keys, or neither (run `bun run push:keys`)",
  })
  .refine((e) => !e.VAPID_PUBLIC_KEY || /^(mailto:|https:\/\/)/.test(e.VAPID_SUBJECT), {
    path: ["VAPID_SUBJECT"],
    message: "must be mailto:you@example.com or an https:// URL when push is on",
  })
  .refine((e) => e.NODE_ENV !== "production" || e.VAPID_PUBLIC_KEY !== "", {
    path: ["VAPID_PUBLIC_KEY"],
    message: "is required in production (reminders arrive by push)",
  })
  .refine((e) => e.NODE_ENV !== "production" || e.SIGNUP_ALLOWLIST.length > 0, {
    path: ["SIGNUP_ALLOWLIST"],
    message: "must list at least one email in production (sign-up is invite-only)",
  });

export type Env = z.infer<typeof EnvSchema>;

/** Validates process.env. Throws with every problem listed, so the server refuses to start half-configured. */
export function parseEnv(source: Record<string, string | undefined> = process.env): Env {
  const result = EnvSchema.safeParse(source);
  if (!result.success) {
    const problems = result.error.issues.map((i) => `  - ${i.path.join(".")}: ${i.message}`);
    throw new Error(`Invalid environment:\n${problems.join("\n")}`);
  }
  return result.data;
}

export type PushConfig = { publicKey: string; privateKey: string; subject: string };

/** The Web Push settings, or null when push is switched off. */
export function pushConfig(env: Env): PushConfig | null {
  if (!env.VAPID_PUBLIC_KEY) return null;
  return {
    publicKey: env.VAPID_PUBLIC_KEY,
    privateKey: env.VAPID_PRIVATE_KEY,
    subject: env.VAPID_SUBJECT,
  };
}

export type EmailConfig = { apiKey: string; from: string };

/** Email settings, or null when email is switched off. */
export function emailConfig(env: Env): EmailConfig | null {
  return env.RESEND_API_KEY ? { apiKey: env.RESEND_API_KEY, from: env.EMAIL_FROM } : null;
}
