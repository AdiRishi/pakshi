import { Call, Events, hash, Refusal, transaction } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

import { fillIn } from "./actions/fill-in.ts";
import type { DataInput } from "./contract/index.ts";

/** Tells the site about something that one of its extensions did. */
export const emit = Effect.fn("events.emit")(function* ({
  event,
  values,
}: DataInput<"events.emit">) {
  const { extension, release, run } = yield* Call;
  const declared = release.definition.extensionEvents?.[event];
  if (!declared || declared.extension !== extension)
    return yield* new Refusal({
      code: "invalid",
      message: `There is no event "${event}" of this extension.`,
      fix: "Add it to events in defineExtension.",
    });
  const payload = yield* fillIn(event, declared.fields, values);
  // A handler that failed runs again, and the site must be able to tell that it knows this one.
  const eventId = run === null ? undefined : yield* hash(JSON.stringify([run, event, values]));
  const saved = yield* (yield* Events).save(event, payload, null, eventId);
  yield* transaction(Effect.all(saved, { discard: true }));
});
