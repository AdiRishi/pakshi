import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { readObject, writeObject } from "./account/bucket.ts";

// The Cloud site writes the time here and into its own records, there first. So if its records have
// an earlier one, somebody has brought them back from a backup, or taken them back.

const key = "cloud-site.json";
const Written = Schema.fromJsonString(Schema.Struct({ time: Schema.DateFromString }));

/** What `noteTime` wrote last, or `null`. */
export const lastTime = Effect.fn("lastTime")(function* () {
  const found = yield* readObject(key);
  if (!found) return null;
  const text = new TextDecoder().decode(found.bytes);
  return (yield* Effect.orDie(Schema.decodeEffect(Written)(text))).time;
});

export const noteTime = Effect.fn("noteTime")(function* (time: Date) {
  const text = yield* Effect.orDie(Schema.encodeEffect(Written)({ time }));
  yield* writeObject(key, new TextEncoder().encode(text));
});
