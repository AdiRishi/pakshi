import { Call, Database, Events, hash, Refusal } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

import { fillIn } from "./actions/fill-in.ts";
import type { OwnEvent } from "./contract/index.ts";

/**
 * Tells the handlers of the site about something that its own code or one of its extensions did.
 * Whoever asks has opened the transaction, so the event is saved with whatever else is in that.
 */
export const emit = Effect.fn("events.emit")(function* ({ event, values, once }: OwnEvent) {
  const { extension, release, run } = yield* Call;
  const declared = release.definition.events?.[event];
  if (!declared || (declared.extension ?? null) !== extension)
    return yield* new Refusal({
      code: "invalid",
      message:
        extension === null
          ? `There is no event "${event}" of this site.`
          : `There is no event "${event}" of this extension.`,
      fix: `Add it to events in ${extension === null ? "defineSite" : "defineExtension"}.`,
    });
  const payload = yield* fillIn(event, declared.fields, values);
  const { sql } = yield* Database;
  // A handler that failed runs again, and the site must be able to tell that it knows this one.
  const eventId = run === null ? undefined : yield* hash(JSON.stringify([run, event, values]));
  if (once !== null) {
    const first = yield* sql`INSERT INTO pakshi_events_once (key)
      VALUES (${yield* hash(event, once)}) ON CONFLICT DO NOTHING RETURNING key`;
    if (!first.length) return;
  }
  yield* Effect.all(yield* (yield* Events).save(event, payload, null, eventId), { discard: true });
});
