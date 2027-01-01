import { hour } from "@repo/definition/time";

import { site } from "../site";

/**
 * Whether to write down that a login or a key was used. A deployment asks every second, and nobody
 * needs to know it so exactly.
 */
export const isNewUse = (usedAt: Date | null) =>
  !usedAt || usedAt.getTime() < site.now().getTime() - hour;
