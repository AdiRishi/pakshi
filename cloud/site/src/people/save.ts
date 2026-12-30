import { type Actor, Refused, type Right } from "@repo/cloud-contract";
import type { BatchOf } from "pakshi";

import { failWith } from "../data/refusals";
import { site } from "../site";
import { type Asked, onlyForCaller, onlyWith } from "./people";

/** Whoever does something here. The callers have checked that they may. */
export interface By {
  readonly actor: Actor;
  readonly right: Right;
}

export const hasChanged = () =>
  new Refused({ reason: "Somebody else changed this a moment ago. Load the page again." });

/** Saves something as long as whoever asks still may. What the database refuses becomes what they read. */
export async function save(
  by: By | Asked | null,
  write: (data: BatchOf<typeof site.system>) => void,
  {
    isThere = hasChanged,
    ...options
  }: NonNullable<Parameters<typeof site.system.batch>[1]> & {
    readonly isThere?: () => Refused;
  } = {},
) {
  await site.system
    .batch(
      (data) => {
        if (by && "required" in by) onlyForCaller(data, by);
        else if (by) onlyWith(data, by.right);
        write(data);
      },
      by ? { ifAccountsActive: [{ id: by.actor.accountId }], ...options } : options,
    )
    .catch(failWith(isThere, "duplicate"))
    .catch(failWith(hasChanged, "condition", "not_found"));
}

/** Worker callbacks cannot transport the console's refusal classes. */
export const authorize = (write: () => Promise<void>) => async () => {
  try {
    await write();
    return true;
  } catch (error) {
    if (error instanceof Refused) return false;
    throw error;
  }
};
