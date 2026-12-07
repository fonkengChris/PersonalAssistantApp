import { text, timestamp, uuid } from "drizzle-orm/pg-core";
import { user } from "./auth";

/** timestamptz stored in UTC (rule 1), read as JS Date. */
export const utc = (name: string) => timestamp(name, { withTimezone: true, mode: "date" });

export const id = () => uuid("id").primaryKey().defaultRandom();

export const createdAt = () => utc("created_at").notNull().defaultNow();

export const updatedAt = () =>
  utc("updated_at")
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date());

/** Owner of the row. Every user-data table has one (rule 4); deleting the user deletes their data. */
export const userId = () =>
  text("user_id")
    .notNull()
    .references(() => user.id, { onDelete: "cascade" });
