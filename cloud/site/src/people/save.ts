import { type Actor, Refused, type Right } from "@repo/cloud-contract";
import { type BatchOf, refused } from "pakshi";

import { site } from "../site";
import { onlyWith } from "./people";

/** Whoever does something here. The callers have checked that they may. */
export interface By {
  readonly actor: Actor;
  readonly right: Right;
}

export const hasChanged = () =>
  new Refused({ reason: "Somebody else changed this a moment ago. Load the page again." });

/** Saves something as long as whoever asks still may. What the database refuses becomes what they read. */
export async function save(
  by: By | null,
  write: (data: BatchOf<typeof site.system>) => void,
  isThere = hasChanged,
) {
  try {
    await site.system.batch((data) => {
      if (by) onlyWith(data, by.right);
      write(data);
    });
  } catch (error) {
    if (refused(error, "duplicate")) throw isThere();
    if (refused(error, "condition", "not_found")) throw hasChanged();
    throw error;
  }
}
