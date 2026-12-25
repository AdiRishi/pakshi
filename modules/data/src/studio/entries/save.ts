import { type Fields, labelOf, permissionOn } from "@repo/definition";
import { encode, refuseProblems } from "@repo/fields";
import { Call, checkRights, fieldIsLocked } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import type { StaffInput } from "../../contract/staff.ts";
import { bringBackEntry } from "../../publishing/bring-back.ts";
import { deleteEntry } from "../../publishing/delete-entry.ts";
import { saveDraft, type EntryName } from "../../publishing/draft.ts";
import { publish } from "../../publishing/publish.ts";
import { schedule, unschedule } from "../../publishing/schedule.ts";
import { stateAfter } from "../../publishing/state.ts";
import { unpublish } from "../../publishing/unpublish.ts";
import { listVersions, restoreVersion } from "../../publishing/versions.ts";
import type { Collection } from "../../schema/layout.ts";
import { findForContent } from "../find.ts";

type Seo = NonNullable<StaffInput<"content.save_draft">["seo"]>;

const seoFields: Fields = { image: { kind: "image", label: "Picture", optional: true } };
const readPicture = Schema.decodeUnknownOption(Schema.Tuple([Schema.String, Schema.String]));

/** What staff wrote for search engines, as a draft keeps it. */
const readSeo = Effect.fnUntraced(function* ({ title, description, image }: Seo) {
  const { stored, problems } = yield* encode(seoFields, { image });
  yield* refuseProblems("seo", problems);
  const picture = Option.getOrUndefined(readPicture(Object.values(stored)[0]));
  return {
    ...(title?.trim() ? { title: title.trim() } : undefined),
    ...(description?.trim() ? { description: description.trim() } : undefined),
    ...(picture ? { image: picture } : undefined),
  };
});

/** Refuses fields with `changeNeeds` from whoever lacks that, such as the prices of a product. */
const checkLocked = Effect.fnUntraced(function* (
  { definition }: Collection,
  changed: readonly string[],
) {
  const { staff } = yield* Call;
  for (const name of changed) {
    const field = definition.fields[name];
    if (field && "changeNeeds" in field && field.changeNeeds !== undefined)
      if (staff && !staff.permissions.includes(field.changeNeeds))
        return yield* fieldIsLocked(name, labelOf(name, field));
  }
});

export const saveEntry = Effect.fnUntraced(function* (input: StaffInput<"content.save_draft">) {
  yield* checkLocked(yield* findForContent(input.collection), Object.keys(input.values));
  const { seo, ...draft } = input;
  yield* saveDraft(seo ? { ...draft, seo: yield* readSeo(seo) } : draft);
  return yield* stateAfter(input);
});

/** Does something to an entry that staff can see, and answers with where it stands then. */
const changing =
  <Input extends EntryName, E, R>(change: (input: Input) => Effect.Effect<unknown, E, R>) =>
  (input: Input) =>
    findForContent(input.collection).pipe(
      Effect.andThen(change(input)),
      Effect.andThen(stateAfter(input)),
    );

export const publishEntry = changing(publish);
export const unpublishEntry = changing(unpublish);
export const unscheduleEntry = changing(unschedule);
/** A version has every field as it was then, so it can bring back an old price. */
export const restoreEntry = changing((input: StaffInput<"content.restore_version">) =>
  findForContent(input.collection).pipe(
    Effect.andThen((collection) =>
      checkLocked(collection, Object.keys(collection.definition.fields)),
    ),
    Effect.andThen(restoreVersion(input)),
  ),
);
export const undeleteEntry = changing(bringBackEntry);
export const scheduleEntry = changing((input: StaffInput<"content.schedule">) =>
  schedule({ ...input, at: new Date(input.at) }),
);

/** Whoever can't publish can't take something off the website by deleting it either. */
export const removeEntry = Effect.fnUntraced(function* (input: StaffInput<"content.delete">) {
  const { staff } = yield* Call;
  const { published, scheduled } = yield* stateAfter(input);
  if (staff && (published.length || scheduled))
    yield* checkRights(staff, permissionOn(input.collection, "publish"));
  yield* deleteEntry(input);
  return null;
});

export const versionsOfEntry = Effect.fnUntraced(function* (input: EntryName) {
  yield* findForContent(input.collection);
  const versions = yield* listVersions(input);
  return versions.map(({ number, title, languages, made_at, made_by, published_at }) => ({
    number,
    title,
    languages,
    at: made_at,
    by: made_by,
    isPublished: published_at !== null,
  }));
});
