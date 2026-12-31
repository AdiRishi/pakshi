import { type CollectionDefinition, sentByVisitors } from "@repo/definition";
import { mayDo as has, type StaffAccess, staffRefusal } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

import { Collections } from "../schema/collections.ts";
import { isContent, type Collection, type ShownCollection } from "../schema/layout.ts";
import { forStaff } from "../texts/staff/index.ts";

/** A collection for a call of Studio, twice, so that whoever uses it says which one. */
export interface Found {
  /** As the site wrote it: for every write, for the site's own rules and filters, and for its code. */
  readonly whole: Collection;
  /** Without what the site hides from staff: for everything that answers the person. */
  readonly seen: ShownCollection;
}

/** Finds a collection for a call. One that the site hides from staff isn't there for them. */
const find = (belongs: (collection: Collection) => boolean) =>
  Effect.fnUntraced(function* (name: string) {
    const whole = (yield* Collections.all).get(name);
    if (!whole || !belongs(whole))
      return yield* staffRefusal("not_found", forStaff.said("collectionGone"), {
        collection: name,
      });
    const seen = (yield* Collections.forStaff).get(name);
    if (!seen) return yield* Effect.die(new Error(`${name} has no view for staff.`));
    return { whole, seen } satisfies Found;
  });

export const isForContent = ({ definition }: Collection) => isContent(definition);
export const isForRecords = ({ definition }: Collection) =>
  !isContent(definition) && definition.staff !== "hidden";

/** Any that Studio has. */
export const isForStaff = (collection: Collection) =>
  isForContent(collection) || isForRecords(collection);

/** Content and singles, for the calls `content.*`. */
export const findForContent = find(isForContent);
/** Records and forms, for the calls `records.*`. */
export const findForRecords = find(isForRecords);

/** Both. */
export const findForStaff = find(isForStaff);

/** Whether staff change something beside the answers of a form, such as who has dealt with it. */
function hasOwnFields({ made, fields }: CollectionDefinition) {
  if (made !== "form") return false;
  const sent = sentByVisitors(fields);
  return Object.entries(fields).some(
    ([name, field]) =>
      !Object.hasOwn(sent, name) && (("staff" in field && field.staff) || "edit") === "edit",
  );
}

/** What staff may do with it, whoever they are. */
export function allowed({ definition }: Collection) {
  const { made, staff = "edit", staffQuestions = false } = definition;
  const isTheirs = made === "records" && staff === "edit";
  return {
    create: made === "content" || isTheirs,
    change: made === "content" || made === "single" || isTheirs || hasOwnFields(definition),
    // Somebody can ask for what they sent to be deleted.
    delete: made === "content" || made === "form" || isTheirs,
    changeQuestions: staffQuestions,
  };
}

/** A scoped create has to supply its reference, even when other fields can be left to the site. */
export function canSetScope({ staffScope }: Collection, staff: StaffAccess | null) {
  const field = staffScope?.field;
  return (
    field?.kind === "reference" &&
    field.staff !== "read" &&
    (field.changeNeeds === undefined || has(staff, field.changeNeeds))
  );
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
