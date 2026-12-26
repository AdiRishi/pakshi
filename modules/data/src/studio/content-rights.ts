import { permissionOn, type Verb } from "@repo/definition";
import { Call, mayDo } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

import { Collections } from "../schema/collections.ts";
import { isForContent } from "./find.ts";

/** All content of the site, and what of it this person may use in this way. */
export const contentFor = Effect.fnUntraced(function* (verb: Verb) {
  const { staff } = yield* Call;
  const all = [...(yield* (yield* Collections).all).values()].filter(isForContent);
  const names = all.map(({ name }) => name);
  const theirs = names.filter((name) => mayDo(staff, permissionOn(name, verb)));
  return { names, theirs };
});
