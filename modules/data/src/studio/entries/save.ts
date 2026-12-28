import { type Fields, permissionOn } from "@repo/definition";
import { encode, refuseProblems } from "@repo/fields";
import { Call, mayDo as isAllowed, staffRefusal } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import type { StaffInput } from "../../contract/staff.ts";
import { bringBackEntry } from "../../publishing/bring-back.ts";
import { deleteEntry } from "../../publishing/delete-entry.ts";
import { changedSince, type EntryName } from "../../publishing/draft.ts";
import { freeAddress } from "../../publishing/free-address.ts";
import { publish } from "../../publishing/publish.ts";
import { describeRepeat, repeat } from "../../publishing/repeat.ts";
import { askForReview, sendBack, withdrawReview } from "../../publishing/review.ts";
import { saveDraft } from "../../publishing/save-draft.ts";
import { schedule, unschedule } from "../../publishing/schedule.ts";
import { setPublishedAt } from "../../publishing/set-published-at.ts";
import { stateAfter } from "../../publishing/state.ts";
import { takeOfflineAt } from "../../publishing/take-offline-at.ts";
import { unpublish } from "../../publishing/unpublish.ts";
import { discard, listVersions, restoreVersion } from "../../publishing/versions.ts";
import { forStaff } from "../../texts/staff/index.ts";
import { findForContent, mayDo } from "../find.ts";
import { namingWhatNeeds } from "../still-needed.ts";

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
  const { revision } = yield* saveDraft(seo ? { ...draft, seo: yield* readSeo(seo) } : draft);
  const state = yield* stateAfter(input);
  if (state.revision !== revision) return yield* changedSince(input.collection);
  return state;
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
export const takeEntryOfflineAt = changing(takeOfflineAt);
export const setPublishedAtOfEntry = changing(setPublishedAt);
export const askForReviewOfEntry = changing(askForReview);
export const withdrawReviewOfEntry = changing(withdrawReview);
export const sendEntryBack = changing(sendBack);
export const discardEntry = Effect.fnUntraced(function* (input: StaffInput<"content.discard">) {
  yield* findForContent(input.collection);
  const undo = yield* discard(input);
  return { state: yield* stateAfter(input), undo };
});

export const restoreEntry = changing(restoreVersion);
export const undeleteEntry = changing(bringBackEntry);
export const scheduleEntry = changing((input: StaffInput<"content.schedule">) =>
  schedule({ ...input, at: new Date(input.at) }),
);

export const repeatEntry = Effect.fnUntraced(function* (input: StaffInput<"content.repeat">) {
  yield* mayDo((yield* findForContent(input.collection)).whole, "create");
  yield* repeat(input);
  return null;
});
export const beforeRepeat = Effect.fnUntraced(function* (input: EntryName) {
  yield* mayDo((yield* findForContent(input.collection)).whole, "create");
  return yield* describeRepeat(input);
});

/** What visitors have now belongs to whoever can publish. */
const checkOnline = Effect.fnUntraced(function* (input: EntryName) {
  const { staff } = yield* Call;
  const { published, scheduled } = yield* stateAfter(input);
  // About this one entry, and not about the person: they may delete the drafts beside it.
  if (
    (published.length || scheduled) &&
    !isAllowed(staff, permissionOn(input.collection, "publish"))
  )
    return yield* staffRefusal("not_allowed", forStaff.said("publish.onlyPublishers"), {
      collection: input.collection,
      fields: ["id"],
    });
});

export const removeEntry = Effect.fnUntraced(function* (input: StaffInput<"content.delete">) {
  yield* checkOnline(input);
  yield* deleteEntry(input).pipe(Effect.catchTag("Refusal", namingWhatNeeds(input.id)));
  return null;
});

/** Links to the old address stop leading to its page. */
export const freeAddressOfEntry = Effect.fnUntraced(function* (
  input: StaffInput<"content.free_address">,
) {
  yield* checkOnline(input);
  return yield* freeAddress(input);
});

export const versionsOfEntry = Effect.fnUntraced(function* (input: EntryName) {
  yield* findForContent(input.collection);
  const versions = yield* listVersions(input);
  return versions.map(
    ({ number, title, languages, made_at, made_by, published_at, revision, scheduled }) => ({
      number,
      title,
      languages,
      at: made_at,
      by: made_by,
      isPublished: published_at !== null,
      revision,
      scheduled,
      wasPlanned: scheduled !== null,
    }),
  );
});
