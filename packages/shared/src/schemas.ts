import { z } from "zod";
import { CONTACT_MODES } from "./defaults";

/** PATCH /api/circles/:id. Strict: unknown keys (like userId) are rejected. */
export const CircleUpdateSchema = z
  .strictObject({
    name: z.string().trim().min(1).max(40),
    defaultRhythmDays: z.number().int().min(1).max(730),
    defaultMode: z.enum(CONTACT_MODES),
    closenessWeight: z.number().min(0.1).max(5),
  })
  .partial()
  .refine((v) => Object.keys(v).length > 0, "Nothing to update");

export type CircleUpdate = z.infer<typeof CircleUpdateSchema>;

export const IdParamSchema = z.object({ id: z.uuid() });
