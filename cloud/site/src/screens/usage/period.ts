import { usageDays } from "@repo/definition/wire";
import { z } from "zod";

export const period = z.object({
  days: z.number().int().min(1).max(usageDays.maximum).optional().catch(undefined),
});

export const compare = ({ search }: { search: z.infer<typeof period> }) => ({
  days: search.days ?? usageDays.default,
});
