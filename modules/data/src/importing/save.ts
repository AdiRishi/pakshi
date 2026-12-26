import { Call, Refusal, type Thing, transaction } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import type { SqlError } from "effect/sql/SqlError";

import type { ImportedEntry, ImportInput, Outcomes } from "../contract/importing.ts";
import {
  emptyDraft,
  readEntries,
  storeDrafts,
  writeInto,
  type Draft,
} from "../publishing/draft.ts";
import { publishTogether } from "../publishing/publish.ts";
import { shorterIn, valuesIn } from "../publishing/values-in.ts";
import { findCollection } from "../schema/collections.ts";
import { fieldsOf, isContent, type Collection } from "../schema/layout.ts";
import { wholeOf } from "../studio/thing.ts";
import { people } from "../titles/references.ts";
import { approve, isModerated } from "../writing/moderation.ts";
import { keepOldPaths } from "./old-paths.ts";
import { allPeople, savePeople } from "./people.ts";
import { saveRecords } from "./records.ts";
import { inRun } from "./run-line.ts";
import { findImported, rememberImported } from "./standing.ts";

/** The whole entry as a draft. What an earlier import wrote and isn't there any more is gone. */
export const draftOf = Effect.fnUntraced(function* (
  collection: Collection,
  { languages }: ImportedEntry,
) {
  const { languages: known } = (yield* Call).release.definition;
  const fields = fieldsOf(collection.definition);
  const [first] = languages;
  let draft: Draft = emptyDraft;
  for (const { language, values, seo } of languages) {
    const { title, description } = seo;
    const [short] = shorterIn(fields, values, valuesIn(collection, draft, language, known));
    if (first && short)
      return yield* new Refusal({
        code: "invalid",
        message: `In ${language}, ${short.path} has ${short.given}, and in ${first.language} ${short.known}. All languages share them, so write as many in the same order. Keep one that isn't translated, and leave out its words.`,
        collection: collection.name,
        fields: short.path.split(".", 1),
      });
    draft = yield* writeInto(collection, draft, {
      language,
      values,
      seo: {
        ...(title === null ? undefined : { title }),
        ...(description === null ? undefined : { description }),
      },
    });
  }
  return draft;
});

/**
 * Does it for all of them in one batch. If something stops that, each gets a batch of its own, so
 * that one can't stop the others.
 */
const doTogether = <Item, R>(
  items: readonly Item[],
  work: (items: readonly Item[]) => Effect.Effect<void, Refusal | SqlError, R>,
): Effect.Effect<Outcomes, SqlError, R> =>
  work(items).pipe(
    Effect.as<Outcomes>(items.map(() => null)),
    Effect.catchTag("Refusal", ({ code, message }) =>
      items.length > 1
        ? Effect.map(
            Effect.forEach(items, (item) => doTogether([item], work)),
            (each) => each.flat(),
          )
        : Effect.succeed<Outcomes>([{ message, isStaffs: code === "condition" }]),
    ),
  );

type ToSave = ImportInput<"import.save">["entries"];

const queriesAtOnce = 6;

const saveDrafts = Effect.fnUntraced(function* (collection: Collection, toSave: ToSave) {
  const entries = toSave.map(({ entry }) => entry);
  const known = yield* findImported(
    collection,
    entries.map(({ id }) => id),
  );
  const before = yield* readEntries(collection.name, [...known]);
  const drafts = yield* Effect.forEach(
    entries,
    (entry) =>
      Effect.map(draftOf(collection, entry), (draft) => ({
        id: entry.id,
        draft,
        before: before.get(entry.id),
      })),
    { concurrency: queriesAtOnce },
  );
  yield* storeDrafts(collection, drafts, [
    yield* rememberImported(
      collection,
      toSave.map(({ entry: { id }, source }) => ({ id, source })),
    ),
    ...(yield* keepOldPaths(collection.name, entries)),
  ]);
});

export const saveImported = Effect.fn("data.saveImported")(function* ({
  run,
  collection: name,
  entries,
}: ImportInput<"import.save">) {
  const saveIn = <E, R>(thing: Thing, save: (some: ToSave) => Effect.Effect<void, E, R>) =>
    Effect.fnUntraced(function* (some: ToSave) {
      const ids = some.map(({ entry }) => entry.id);
      const saving = yield* inRun({ thing, run, step: "import", ids });
      yield* saving(save(some));
    });
  if (name === people)
    return yield* doTogether(
      entries,
      saveIn(allPeople, (some) => transaction(savePeople(some))),
    );
  const collection = yield* findCollection(name);
  const save = isContent(collection.definition) ? saveDrafts : saveRecords;
  return yield* doTogether(
    entries,
    saveIn(wholeOf(collection), (some) => save(collection, some)),
  );
});

export const publishImported = Effect.fn("data.publishImported")(function* ({
  run,
  collection: name,
  entries,
}: ImportInput<"import.publish">) {
  const collection = yield* findCollection(name);
  return yield* doTogether(
    entries,
    Effect.fnUntraced(function* (some) {
      const ids = some.map(({ id }) => id);
      yield* findImported(collection, ids);
      const saving = yield* inRun({ thing: wholeOf(collection), run, step: "publish", ids });
      yield* saving(
        isModerated(collection)
          ? transaction(approve(collection, ids))
          : publishTogether(
              collection,
              some.map(({ publishedAt, ...one }) => ({
                ...one,
                collection: name,
                imported: { publishedAt },
              })),
            ),
      );
    }),
  );
});
