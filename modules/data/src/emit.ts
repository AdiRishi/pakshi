import { Call, Database, deliveryIdentity, Events, Refusal } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

import { fillIn } from "./actions/fill-in.ts";
import type { OwnEvent } from "./contract/index.ts";

/**
 * Tells the handlers of the site about something that its own code or one of its extensions did.
 * Whoever asks has opened the transaction, so the event is saved with whatever else is in that.
 */
export const emit = Effect.fn("events.emit")(function* ({ event, values, once }: OwnEvent) {
  const { extension, release } = yield* Call;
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
  const { key, id } = yield* deliveryIdentity("event", event, values, once);
  if (key !== null) {
    const { sql } = yield* Database;
    const first = yield* sql`INSERT INTO pakshi_events_once (key) VALUES (${key})
      ON CONFLICT DO NOTHING RETURNING key`;
    if (!first.length) return;
  }
  yield* Effect.all(yield* (yield* Events).save(event, payload, null, id), { discard: true });
});
