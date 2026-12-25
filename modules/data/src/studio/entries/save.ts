import type { Fields } from "@repo/definition";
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
import { encode } from "../../values/encode.ts";
import { refuseProblems } from "../../values/problems.ts";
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

export const saveEntry = Effect.fnUntraced(function* (input: StaffInput<"content.save_draft">) {
  yield* findForContent(input.collection);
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
export const restoreEntry = changing(restoreVersion);
export const undeleteEntry = changing(bringBackEntry);
export const scheduleEntry = changing((input: StaffInput<"content.schedule">) =>
  schedule({ ...input, at: new Date(input.at) }),
);

export const removeEntry = Effect.fnUntraced(function* (input: StaffInput<"content.delete">) {
  yield* findForContent(input.collection);
  yield* deleteEntry(input);
  return null;
});

export const versionsOfEntry = Effect.fnUntraced(function* (input: EntryName) {
  yield* findForContent(input.collection);
  const versions = yield* listVersions(input);
  return versions.map(({ number, languages, published_at, published_by }) => ({
    number,
    languages,
    publishedAt: published_at,
    publishedBy: published_by,
  }));
});
