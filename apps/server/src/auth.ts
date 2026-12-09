import { passkey } from "@better-auth/passkey";
import { APP_NAME } from "@pa/shared";
import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { createAccessControl } from "better-auth/plugins/access";
import { admin } from "better-auth/plugins/admin";
import { defaultStatements } from "better-auth/plugins/admin/access";
import type { Db } from "./db/client";
import { provisionUser } from "./db/provision";
import * as schema from "./db/schema";
import type { EmailMessage } from "./email/mailer";
import { passwordResetEmail } from "./email/password-reset";
import type { Env } from "./env";

type AuthEnv = Pick<Env, "BETTER_AUTH_SECRET" | "BETTER_AUTH_URL" | "SIGNUP"> &
  Partial<Pick<Env, "NODE_ENV">>;

/**
 * Admins manage accounts and nothing else: add, list, switch off (ban) and delete. No
 * impersonation, and no setting someone else's password, email or role, so an admin can't get
 * into another person's data. The admin role itself is granted only by `bun run admin:make`.
 */
const ac = createAccessControl(defaultStatements);
const roles = {
  admin: ac.newRole({
    user: ["create", "list", "get", "ban", "delete"],
    session: ["list", "revoke"],
  }),
  user: ac.newRole({ user: [], session: [] }),
};

/**
 * Better Auth: email + password and passkeys. Mounted at /api/auth on the same origin as the
 * web app, so session cookies are first-party (HTTP-only, Secure in production, SameSite=Lax).
 */
export type AuthDeps = {
  /** Sends account emails (password reset). Without it, the link is logged outside production. */
  sendEmail?: ((message: EmailMessage) => Promise<unknown>) | null;
};

export function createAuth(db: Db, env: AuthEnv, { sendEmail = null }: AuthDeps = {}) {
  const origin = new URL(env.BETTER_AUTH_URL).origin;
  return betterAuth({
    appName: APP_NAME,
    baseURL: origin,
    basePath: "/api/auth",
    secret: env.BETTER_AUTH_SECRET,
    trustedOrigins: [origin],
    database: drizzleAdapter(db, { provider: "pg", schema }),
    emailAndPassword: {
      enabled: true,
      // Closed: only an admin adds people (My account → Users).
      disableSignUp: env.SIGNUP === "closed",
      minPasswordLength: 12,
      // Forgot your password: a one-time link by email, valid for an hour. Using it signs out
      // every device, in case someone else had the old password.
      resetPasswordTokenExpiresIn: 60 * 60,
      revokeSessionsOnPasswordReset: true,
      sendResetPassword: async ({ user, url }) => {
        const message = passwordResetEmail(user, url);
        if (sendEmail) {
          // Not awaited, so the answer takes the same time whether or not the account exists.
          void sendEmail(message).catch((err) => console.error("Password reset email failed", err));
        } else if ((env.NODE_ENV ?? process.env.NODE_ENV) !== "production") {
          console.warn(`Email is off, so here's the password reset link for ${user.email}: ${url}`);
        } else {
          console.error("Password reset asked for, but email isn't set up (RESEND_API_KEY).");
        }
      },
    },
    // Per client address (Render passes it in X-Forwarded-For). Off in tests, which sign up a
    // lot from one place. Kept in memory: one server.
    rateLimit: {
      enabled: (env.NODE_ENV ?? process.env.NODE_ENV) !== "test",
      window: 60,
      max: 100,
      customRules: {
        "/sign-in/email": { window: 300, max: 10 },
        "/sign-up/email": { window: 3600, max: 5 },
        "/passkey/*": { window: 60, max: 20 },
        "/request-password-reset": { window: 3600, max: 5 },
        "/reset-password": { window: 300, max: 10 },
        "/change-password": { window: 300, max: 10 },
      },
    },
    session: {
      expiresIn: 60 * 60 * 24 * 30, // 30 days: it's a phone app you open every day
      updateAge: 60 * 60 * 24,
    },
    plugins: [
      passkey({
        rpID: new URL(origin).hostname,
        rpName: APP_NAME,
        origin,
      }),
      admin({
        ac,
        roles,
        bannedUserMessage: "This account has been switched off. Ask whoever invited you.",
      }),
    ],
    databaseHooks: {
      user: {
        create: {
          // A new account starts with settings and the default circles.
          after: async (user) => {
            await provisionUser(db, user.id);
          },
        },
      },
    },
  });
}

export type Auth = ReturnType<typeof createAuth>;
