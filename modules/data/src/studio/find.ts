import { staffRefusal } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

import { Collections } from "../schema/collections.ts";
import { isContent, type Collection } from "../schema/layout.ts";
import { forStaff } from "../texts/staff/index.ts";

/** Finds a collection for a call. One that the site hides from staff isn't there for them. */
const find = (belongs: (collection: Collection) => boolean) =>
  Effect.fnUntraced(function* (name: string) {
    const collection = (yield* (yield* Collections).forStaff).get(name);
    if (collection && belongs(collection)) return collection;
    return yield* staffRefusal("not_found", forStaff.said("collectionGone"), { collection: name });
  });

export const isForContent = ({ definition }: Collection) => isContent(definition);
export const isForRecords = ({ definition }: Collection) =>
  !isContent(definition) && definition.staff !== "hidden";

/** Content and singles, for the calls `content.*`. */
export const findForContent = find(isForContent);
/** Records and forms, for the calls `records.*`. */
export const findForRecords = find(isForRecords);

/** Any that Studio has. */
export const findForStaff = find((one) => isForContent(one) || isForRecords(one));

/** What staff may do with it, whoever they are. */
export function allowed({ definition }: Collection) {
  const { made, staff = "edit", staffQuestions = false } = definition;
  const isTheirs = made === "records" && staff === "edit";
  return {
    create: made === "content" || isTheirs,
    change: made === "content" || made === "single" || isTheirs,
    // Somebody can ask for what they sent to be deleted.
    delete: made === "content" || made === "form" || isTheirs,
    changeQuestions: staffQuestions,
  };
}

export const mayDo = Effect.fnUntraced(function* (
  collection: Collection,
  what: "create" | "change" | "delete" | "changeQuestions",
) {
  if (allowed(collection)[what]) return;
  return yield* staffRefusal("not_allowed", forStaff.said("onlySite"), {
    collection: collection.name,
  });
});
