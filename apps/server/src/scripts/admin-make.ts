/**
 * Makes someone an admin: the only way the role is granted (the app can't, so it can't be
 * escalated from a browser). Promotes an existing account, or creates one and prints a
 * one-time link to choose a password.
 *   bun run admin:make you@example.com "Your Name"
 * On Render: the web service's Shell tab, `bun apps/server/src/scripts/admin-make.ts ...`.
 */
import { setPasswordLink } from "../admin/invites";
import { createAuth } from "../auth";
import { createDb } from "../db/client";
import { parseEnv } from "../env";

const [emailArg, ...nameParts] = process.argv.slice(2);
const email = emailArg?.trim().toLowerCase();
if (!email?.includes("@")) {
  console.error('Usage: bun run admin:make you@example.com "Your Name"');
  process.exit(1);
}

const env = parseEnv();
const { db, pool } = createDb(env.DATABASE_URL);
const auth = createAuth(db, env);
const ctx = await auth.$context;

try {
  const existing = await ctx.internalAdapter.findUserByEmail(email);
  if (existing) {
    await ctx.internalAdapter.updateUser(existing.user.id, { role: "admin" });
    console.log(`${existing.user.name} <${email}> is now an admin.`);
  } else {
    const name = nameParts.join(" ").trim() || email.split("@")[0] || email;
    const { user } = await auth.api.createUser({ body: { name, email, role: "admin" } });
    const link = await setPasswordLink(auth, user.id);
    console.log(`Created ${name} <${email}> as an admin.`);
    console.log(`Open this link to choose the password (works once, for a week):\n\n${link}\n`);
  }
} finally {
  await pool.end();
}
