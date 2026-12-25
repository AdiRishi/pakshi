import { type Permission, permissionOn } from "@repo/definition";
import { Call } from "@repo/module/runtime";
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
  const has = (permission: Permission) => staff?.permissions.includes(permission) === true;
  const seesAll = has("people.read") || has("payments.read");
  const references = entries
    .filter(({ collection }) => seesAll || has(permissionOn(collection, "read")))
    .map(({ collection, id }) => ({ to: collection, id }));
  const { languages } = release.definition;
  return yield* titlesOf(yield* (yield* Collections).all, references, languages[0]);
});

export const findEntries = Effect.fn("entries.find")(function* ({
  collection,
  search,
}: StaffInput<"entries.find">) {
  const { languages } = (yield* Call).release.definition;
  return yield* chooseFrom(yield* findForStaff(collection), {
    language: languages[0],
    search,
    isDraftFine: false,
  });
});
