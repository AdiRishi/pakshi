import type { Records } from "pakshi";

import type { repairs } from "./collections/repairs.ts";
import type { Outcome, Repair } from "./repairs.ts";

type Repairs = Pick<Records<typeof repairs>, "update">;

/** Saves what the shop's rules allow, against the version the staff member saw. */
export async function applyOutcome(records: Repairs, repair: Repair, outcome: Outcome) {
  if ("refused" in outcome) return { status: "refused", message: outcome.refused } as const;
  const { status } = await records.update(repair.id, {
    ifVersion: repair.version,
    changes: outcome.changes,
  });
  if (status === "saved") return { status: "done" } as const;
  return {
    status: "refused",
    message: "Someone else changed this repair. Reload it and check again.",
  } as const;
}
