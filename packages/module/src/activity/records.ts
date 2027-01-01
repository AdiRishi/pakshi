import { labelOf } from "@repo/definition";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import type { SqlError } from "effect/sql/SqlError";

import { Call } from "../calls/call.ts";
import type { Thing } from "./thing.ts";

export interface RecordHistory {
  readonly selections: (
    call: Call["Service"],
    bind: (value: string) => string,
  ) => readonly {
    readonly collection: string;
    readonly text: string;
  }[];
  readonly inherited: readonly string[];
  readonly omitChange: (kind: string | null, name: string, collection: string | null) => boolean;
}

/** The data module supplies the current record selection and identifies saved text derived from it. */
export const ActivityRecords = Context.Reference<Effect.Effect<RecordHistory, SqlError, Call>>(
  "@repo/module/ActivityRecords",
  {
    // Without the data module, no record or saved reference text can be resolved.
    defaultValue: () =>
      Effect.map(Call, ({ release }) => ({
        selections: () => [],
        inherited: Object.keys(release.definition.collections),
        omitChange: (kind, name) =>
          kind === "entry" ||
          (kind === "person" && release.definition.accounts?.fields?.[name]?.kind === "reference"),
      })),
  },
);

/** A later release can remove a reference field, leaving no way to recognize its saved text. */
export const forHistory = Effect.fnUntraced(function* (things: readonly (Thing | null)[]) {
  if (!things.some((thing) => thing?.kind === "entry" || thing?.kind === "person")) return things;
  const { collections } = (yield* Call).release.definition;
  if (!Object.values(collections).some((one) => one.staffScope)) return things;
  const { inherited, omitChange } = yield* yield* ActivityRecords;
  return things.map((thing) => {
    if (!thing || (thing.kind !== "entry" && thing.kind !== "person")) return thing;
    const { kind, collection } = thing;
    const name =
      collection && inherited.includes(collection)
        ? labelOf(collection, collections[collection] ?? {})
        : thing.name;
    const fields = Object.fromEntries(
      Object.entries(thing.fields).filter(([key]) => !omitChange(kind, key, collection ?? null)),
    );
    return { ...thing, name, fields };
  });
});
