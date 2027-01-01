import { permissionOn } from "@repo/definition";
import { Call, mayWork, staffRefusal } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

import type { StaffInput } from "../../contract/staff.ts";
import { Collections } from "../../schema/collections.ts";
import { forStaff } from "../../texts/staff/index.ts";
import { pointsInto } from "../../titles/references.ts";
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
  collection: name,
  search,
}: StaffInput<"entries.find">) {
  const { release, staff } = yield* Call;
  const { languages, accounts } = release.definition;
  const { seen } = yield* findForStaff(name);
  // Whoever edits a person chooses what their fields point at, also where they can't open it.
  if (
    !mayWork(staff, permissionOn(name, "read"), seen.staffScope?.directory) &&
    !pointsInto(accounts?.fields ?? {}, name)
  )
    return yield* staffRefusal("not_found", forStaff.said("collectionGone"), { collection: name });
  return yield* chooseFrom(seen, { language: languages[0], search, isDraftFine: false });
});
