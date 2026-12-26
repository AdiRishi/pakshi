import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { jsonObject } from "./account/bucket.ts";

// The Cloud site writes the time here and into its own records, there first. So if its records have
// an earlier one, somebody has brought them back from a backup, or taken them back.

const written = jsonObject("cloud-site.json", Schema.Struct({ time: Schema.DateFromString }));

/** What `noteTime` wrote last, or `null`. */
export const lastTime = Effect.map(written.read, (found) => found && found.time);
export const noteTime = (time: Date) => written.write({ time });
