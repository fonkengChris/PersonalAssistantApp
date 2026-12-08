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
  })
  .refine((e) => e.NODE_ENV !== "production" || e.BETTER_AUTH_URL.startsWith("https://"), {
    path: ["BETTER_AUTH_URL"],
    message: "must be https:// in production",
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
