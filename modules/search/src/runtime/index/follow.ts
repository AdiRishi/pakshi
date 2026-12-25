import { PublishedChanges } from "@repo/data";
import { Call, Jobs } from "@repo/runtime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { forgetJob } from "./rebuild.ts";
import { updateJob } from "./update.ts";

/** Saves a job with every change of an entry that visitors can find. */
export const followChanges = Layer.effect(
  PublishedChanges,
  Effect.map(Jobs, ({ save }) => {
    const searched = Effect.map(
      Call,
      ({ release }) => new Set(Object.keys(release.definition.search ?? {})),
    );
    return {
      changed: ({ collection, id }) =>
        Effect.flatMap(searched, (names) =>
          Effect.forEach(names.has(collection) ? [id] : [], (entry) =>
            save(updateJob, { collection, entries: [entry] }, { key: `${collection}/${entry}` }),
          ),
        ),
      deleted: (collections) =>
        Effect.flatMap(searched, (names) =>
          Effect.forEach(
            collections.filter((name) => names.has(name)),
            (collection) => save(forgetJob, { collection }, { key: collection }),
          ),
        ),
    };
  }),
);
