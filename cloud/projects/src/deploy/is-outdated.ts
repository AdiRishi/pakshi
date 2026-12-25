import * as Effect from "effect/Effect";

import { findDeleted } from "../claims.ts";
import type { Project } from "../platform.ts";
import type { Found } from "./look.ts";
import type { Wanted } from "./step.ts";

/**
 * Whether a project's record is older than Cloudflare, as after a restore of the Cloud site from a
 * backup. Then nobody wanted now what it says. A project whose data should go has to say the same
 * date itself, because somebody can have brought it back without another release.
 */
export const isOutdated = Effect.fnUntraced(function* (
  { id, name }: Project,
  want: Wanted,
  { mark }: Found,
) {
  if ((mark?.release ?? 0) > want.known) return true;
  if (want.state !== "deleted" || mark?.goesAt === want.goesAt) return false;
  // The scripts go first, so a deletion that stopped halfway has no mark any more.
  return mark !== null || (yield* findDeleted(name))?.project !== id;
});
