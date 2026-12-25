import { staffRefusal } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

import { Collections } from "../schema/collections.ts";
import { isContent, type Collection } from "../schema/layout.ts";

/**
 * Finds a collection for a call that needs an area. One of the other area, or one that the site hides
 * from staff, isn't there for them.
 */
const find = (belongs: (collection: Collection) => boolean) =>
  Effect.fnUntraced(function* (name: string) {
    const collection = (yield* (yield* Collections).all).get(name);
    if (collection && belongs(collection)) return collection;
    return yield* staffRefusal(
      "not_found",
      {
        en: "This part of the site isn't there any more.",
        fr: "Cette partie du site n'existe plus.",
      },
      { collection: name },
    );
  });

/** The part of Studio where staff find this collection. `null` for one that the site hides. */
export function areaOf({ definition }: Collection) {
  if (isContent(definition)) return "content";
  return definition.staff === "hidden" ? null : "records";
}
export const isForContent = (collection: Collection) => areaOf(collection) === "content";
export const isForRecords = (collection: Collection) => areaOf(collection) === "records";

/** Content and singles, for the area "content". */
export const findForContent = find(isForContent);
/** Records and forms, for the area "records". */
export const findForRecords = find(isForRecords);

/** Any that Studio has, for a call that looks into both areas. */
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
  return yield* staffRefusal(
    "not_allowed",
    { en: "Only the site itself changes this.", fr: "Seul le site lui-même peut modifier cela." },
    { collection: collection.name },
  );
});
