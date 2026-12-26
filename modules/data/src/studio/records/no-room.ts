import { Call, staffRefusal } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Predicate from "effect/Predicate";

import { fullPlace, type WriteRefusal } from "../../capacity/rules.ts";
import type { Row } from "../../contract/index.ts";
import { Collections } from "../../schema/collections.ts";
import type { Collection } from "../../schema/layout.ts";
import { forStaff } from "../../texts/staff/index.ts";
import { titlesOf } from "../../titles/title.ts";
import { openRecord } from "./open.ts";

interface Wanted {
  readonly id: string;
  readonly values: Row;
}

/** What or who has no room left, such as "Mira", if the rule is about one field that has a name. */
const nameThere = Effect.fnUntraced(function* (
  collection: Collection,
  name: string,
  { id, values }: Wanted,
) {
  const field = collection.fields.get(name)?.field;
  if (field?.kind !== "text" && field?.kind !== "select" && field?.kind !== "reference") return "";
  const value =
    values[name] ??
    (yield* openRecord({ collection: collection.name, id }).pipe(
      Effect.map(({ record }) => record.values[name]),
      // It is a new one.
      Effect.catchTag("Refusal", () => Effect.undefined),
    ));
  const said = Predicate.isString(value) ? value : "";
  if (field.kind !== "reference") return said;
  const { languages } = (yield* Call).release.definition;
  const collections = yield* Collections.forStaff;
  const [found] = yield* titlesOf(collections, [{ to: field.to, id: said }], languages[0]);
  return found?.title ?? "";
});

/** Tells staff who or what is full, because a rule itself only knows the name of the field. */
export const namingWhatIsFull = (collection: Collection, wanted: Wanted) =>
  Effect.fnUntraced(function* (error: WriteRefusal) {
    const full = error[fullPlace];
    if (!full) return yield* error;
    const [field, ...others] = full.place;
    if (field === undefined || others.length) return yield* error;
    const name = yield* nameThere(collection, field, wanted);
    if (!name) return yield* error;
    const { during, max, counts } = full.rule;
    const says =
      during === undefined
        ? "full.now"
        : max === 1 && counts === undefined
          ? "full.taken"
          : "full.then";
    return yield* staffRefusal("full", forStaff.said(says, { name }), {
      collection: collection.name,
      fields: [...full.place, ...(during ?? [])],
    });
  });
