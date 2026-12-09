import { zValidator } from "@hono/zod-validator";
import { AdminUserCreateSchema } from "@pa/shared";
import { Hono } from "hono";
import { createMiddleware } from "hono/factory";
import { awaitingPassword, INVITE_LINK_DAYS, setPasswordLink } from "../admin/invites";
import type { Auth } from "../auth";
import type { EmailMessage } from "../email/mailer";
import { welcomeEmail } from "../email/welcome";
import type { AppEnv } from "../http";

export type AdminDeps = {
  auth: Auth;
  /** Sends the welcome email; null when email is off (the admin copies the link instead). */
  sendEmail: ((message: EmailMessage) => Promise<unknown>) | null;
};

type AuthUser = {
  id: string;
  name: string;
  email: string;
  role?: string | null;
  banned?: boolean | null;
  createdAt: Date;
};

/** Account details only: an admin never sees anyone's people, bills or to-dos. */
async function summary(auth: Auth, u: AuthUser) {
  const pending = await awaitingPassword(auth, u.id);
  return {
    id: u.id,
    name: u.name,
    email: u.email,
    role: u.role === "admin" ? ("admin" as const) : ("user" as const),
    status: u.banned
      ? ("switched-off" as const)
      : pending
        ? ("invited" as const)
        : ("active" as const),
    createdAt: u.createdAt,
  };
}

/**
 * Under /api/admin; admins only (checked here, on the server). Listing, adding and set-password
 * links live here because they need the welcome email; switching off and deleting go straight to
 * Better Auth's admin endpoints (/api/auth/admin/*), which check the same role.
 */
export function adminRoutes({ auth, sendEmail }: AdminDeps) {
  const requireAdmin = createMiddleware<AppEnv>(async (c, next) => {
    if (c.var.user.role !== "admin") return c.json({ error: "That's for admins only." }, 403);
    await next();
  });

  /** Makes a link and emails it; the admin also gets it, to send another way if need be. */
  async function invite(u: { id: string; name: string; email: string }) {
    const link = await setPasswordLink(auth, u.id);
    let emailed = false;
    if (sendEmail) {
      emailed = await sendEmail(welcomeEmail(u, link)).then(
        () => true,
        (err) => {
          console.error("Welcome email failed", err);
          return false;
        },
      );
    }
    return { link, emailed, validDays: INVITE_LINK_DAYS };
  }

  return new Hono<AppEnv>()
    .use(requireAdmin)
    .get("/users", async (c) => {
      const ctx = await auth.$context;
      const users = (await ctx.internalAdapter.listUsers(500)) as AuthUser[];
      const rows = await Promise.all(users.map((u) => summary(auth, u)));
      rows.sort((a, b) => a.name.localeCompare(b.name));
      return c.json({ users: rows });
    })
    .post("/users", zValidator("json", AdminUserCreateSchema), async (c) => {
      const { name, email } = c.req.valid("json");
      const ctx = await auth.$context;
      if (await ctx.internalAdapter.findUserByEmail(email)) {
        return c.json({ error: "Someone with that email already has an account." }, 409);
      }
      // A server-side call: no password, role "user". Provisioning runs as for any new account.
      const { user } = await auth.api.createUser({ body: { name, email } });
      const sent = await invite(user);
      return c.json({ user: await summary(auth, user as AuthUser), ...sent }, 201);
    })
    .post("/users/:id/invite", async (c) => {
      const ctx = await auth.$context;
      const user = await ctx.internalAdapter.findUserById(c.req.param("id"));
      if (!user) return c.json({ error: "That account wasn't found." }, 404);
      if (!(await awaitingPassword(auth, user.id))) {
        return c.json(
          {
            error:
              "They've already set up their sign-in. If they've forgotten their password, they can reset it from the sign-in page.",
          },
          409,
        );
      }
      return c.json(await invite(user));
    });
}
