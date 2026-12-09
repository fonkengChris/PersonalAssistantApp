import { and, eq, exists, or, type SQL, sql } from "drizzle-orm";
import type { PgColumn, PgTable, PgUpdateSetSource } from "drizzle-orm/pg-core";
import type { Executor } from "./client";
import { account, passkey, user, userSettings } from "./schema";

/** Any table with a `userId` column, i.e. every user-data table. */
export type UserTable = PgTable & { userId: PgColumn };

type Insert<T extends UserTable> = Omit<T["$inferInsert"], "userId">;
type Patch<T extends UserTable> = Partial<Omit<T["$inferInsert"], "userId" | "id">>;

/**
 * The only way route code touches user data (rule 4). Every read, update and delete is
 * filtered by `user_id`, and every insert has it stamped on. A row that belongs to someone
 * else simply doesn't exist from here: reads return nothing and writes change nothing.
 *
 * For queries these methods can't express (joins, aggregates), build the WHERE with
 * `owned(table, ...)` so the user filter is never forgotten.
 *
 * To group several writes, use `scopedTransaction`, which hands back a helper bound to a
 * transaction for the same user.
 */
export function forUser(db: Executor, userId: string) {
  if (!userId) throw new Error("forUser requires a userId");

  const owned = <T extends UserTable>(table: T, ...where: (SQL | undefined)[]) =>
    and(eq(table.userId, userId), ...where) as SQL;

  return {
    userId,
    owned,
    /** The underlying executor, for queries built with `owned(...)`. */
    db,

    findMany<T extends UserTable>(table: T, ...where: (SQL | undefined)[]) {
      return db
        .select()
        .from(table as PgTable)
        .where(owned(table, ...where)) as unknown as Promise<T["$inferSelect"][]>;
    },

    async findOne<T extends UserTable>(
      table: T,
      ...where: (SQL | undefined)[]
    ): Promise<T["$inferSelect"] | undefined> {
      const rows = (await db
        .select()
        .from(table as PgTable)
        .where(owned(table, ...where))
        .limit(1)) as T["$inferSelect"][];
      return rows[0];
    },

    insert<T extends UserTable>(table: T, values: Insert<T> | Insert<T>[]) {
      const stamped = (Array.isArray(values) ? values : [values]).map((v) => ({ ...v, userId }));
      return db
        .insert(table)
        .values(stamped as T["$inferInsert"][])
        .returning() as unknown as Promise<T["$inferSelect"][]>;
    },

    /**
     * Inserts rows, skipping any that would break a unique constraint, and returns only the
     * rows actually inserted. Used to claim reminders exactly once (rule 3).
     */
    insertOrSkip<T extends UserTable>(table: T, values: Insert<T> | Insert<T>[]) {
      const stamped = (Array.isArray(values) ? values : [values]).map((v) => ({ ...v, userId }));
      return db
        .insert(table)
        .values(stamped as T["$inferInsert"][])
        .onConflictDoNothing()
        .returning() as unknown as Promise<T["$inferSelect"][]>;
    },

    update<T extends UserTable>(table: T, patch: Patch<T>, ...where: (SQL | undefined)[]) {
      // Strip any userId smuggled in at runtime: rows can't be handed to another user.
      const { userId: _ignored, ...safe } = patch as Record<string, unknown>;
      return db
        .update(table)
        .set(safe as PgUpdateSetSource<T>)
        .where(owned(table, ...where))
        .returning() as unknown as Promise<T["$inferSelect"][]>;
    },

    delete<T extends UserTable>(table: T, ...where: (SQL | undefined)[]) {
      return db
        .delete(table)
        .where(owned(table, ...where))
        .returning() as unknown as Promise<T["$inferSelect"][]>;
    },
  };
}

export type Scoped = ReturnType<typeof forUser>;

/** Runs `fn` in a transaction, with data access scoped to the same user. */
export function scopedTransaction<R>(scoped: Scoped, fn: (tx: Scoped) => Promise<R>): Promise<R> {
  return scoped.db.transaction((tx) => fn(forUser(tx, scoped.userId)));
}

/**
 * Every active user's id: the scheduler's starting point. Jobs that act for all users list the
 * ids here, then do all their reading and writing through `forUser` (rule 4). Left out: accounts
 * an admin has switched off, and people invited who haven't set up a sign-in yet (no reminders
 * or weekly emails before they've even opened the app).
 */
export async function allUserIds(db: Executor): Promise<string[]> {
  const hasSignIn = or(
    exists(db.select().from(account).where(eq(account.userId, user.id))),
    exists(db.select().from(passkey).where(eq(passkey.userId, user.id))),
  );
  const rows = await db
    .select({ userId: userSettings.userId })
    .from(userSettings)
    .innerJoin(user, eq(user.id, userSettings.userId))
    .where(and(sql`${user.banned} is not true`, hasSignIn));
  return rows.map((r) => r.userId);
}

/**
 * Whose Tasker webhook token this is, by its hash (rule 8). Like `allUserIds`, the one lookup
 * that can't start from a user: it returns only the id, and the webhook then reads and writes
 * through `forUser` (rule 4).
 */
export async function userIdForWebhookToken(db: Executor, tokenHash: string) {
  const [row] = await db
    .select({ userId: userSettings.userId })
    .from(userSettings)
    .where(eq(userSettings.webhookTokenHash, tokenHash))
    .limit(1);
  return row?.userId ?? null;
}
