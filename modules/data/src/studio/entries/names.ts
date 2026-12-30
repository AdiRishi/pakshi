import { permissionOn } from "@repo/definition";
import { Call, mayWork } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

import type { StaffInput } from "../../contract/staff.ts";
import { Collections } from "../../schema/collections.ts";
import { titlesOf } from "../../titles/title.ts";
import { chooseFrom } from "../choices.ts";
import { findForStaff } from "../find.ts";

export const titlesOfEntries = Effect.fn("entries.titles")(function* ({
  entries,
}: StaffInput<"entries.titles">) {
  const { release, staff } = yield* Call;
  const collections = yield* Collections.forStaff;
  const references = entries
    .filter(({ collection }) =>
      mayWork(
        staff,
        permissionOn(collection, "read"),
        collections.get(collection)?.staffScope?.directory,
      ),
    )
    .map(({ collection, id }) => ({ to: collection, id }));
  const { languages } = release.definition;
  return yield* titlesOf(collections, references, languages[0]);
});

export const findEntries = Effect.fn("entries.find")(function* ({
  collection,
  search,
}: StaffInput<"entries.find">) {
  const { languages } = (yield* Call).release.definition;
  return yield* chooseFrom((yield* findForStaff(collection)).seen, {
    language: languages[0],
    search,
    isDraftFine: false,
  });
});
