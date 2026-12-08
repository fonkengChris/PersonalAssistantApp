import { DEFAULT_CIRCLES } from "@pa/shared";
import type { Db } from "./client";
import { circles, userSettings } from "./schema";

/**
 * Creates a new user's settings row and default circles. Idempotent: safe to call again
 * (e.g. if the first attempt failed after the user row was created).
 */
export async function provisionUser(db: Db, userId: string) {
  await db.transaction(async (tx) => {
    const created = await tx
      .insert(userSettings)
      .values({ userId })
      .onConflictDoNothing()
      .returning({ userId: userSettings.userId });
    if (created.length === 0) return; // already provisioned
    await tx
      .insert(circles)
      .values(DEFAULT_CIRCLES.map((c, i) => ({ ...c, userId, sortOrder: i })))
      .onConflictDoNothing();
  });
}
