import { readGiven } from "@repo/fields";
import { Call, Refusal, tell, type Thing, transaction } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import type { SqlError } from "effect/sql/SqlError";

import { hasCheck } from "../checks/ask-site.ts";
import { goods } from "../contract/goods.ts";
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
import { queriesAtOnce } from "../queries.ts";
import { findCollection } from "../schema/collections.ts";
import { fieldsOf, isContent, type Collection } from "../schema/layout.ts";
import { wholeOf } from "../studio/thing.ts";
import { people, referencesIn } from "../titles/references.ts";
import { approve, isModerated } from "../writing/moderation.ts";
import { keepOldPaths } from "./old-paths.ts";
import { allPeople, savePeople } from "./people.ts";
import { saveRecords } from "./records.ts";
import { inRun } from "./run-line.ts";
import { changedImport, findImported, rememberImported } from "./standing.ts";

/** The whole entry as a draft. What an earlier import wrote and isn't there any more is gone. */
export const draftOf = Effect.fnUntraced(function* (
  collection: Collection,
  { languages }: ImportedEntry,
) {
  const { languages: known } = (yield* Call).release.definition;
  const fields = fieldsOf(collection.definition);
  const [first] = languages;
  const generated = new Set<string>();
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
    draft = yield* writeInto(
      collection,
      draft,
      {
        language,
        values,
        seo: {
          ...(title === null ? undefined : { title }),
          ...(description === null ? undefined : { description }),
        },
      },
      { generated },
    );
  }
  return draft;
});

/**
 * Does it for all of them in one batch. If something stops that, each gets a batch of its own, so
 * that one can't stop the others.
 */
const doTogether = Effect.fnUntraced(function* <Item, R>(
  items: readonly Item[],
  work: (items: readonly Item[]) => Effect.Effect<void, Refusal | SqlError, R>,
): Effect.fn.Return<Outcomes, SqlError, R> {
  const alone = Effect.map(
    Effect.forEach(items, (item) => outcomeOf(work([item]))),
    (each): Outcomes => each,
  );
  if (items.length === 1) return yield* alone;
  return yield* work(items).pipe(
    Effect.as<Outcomes>(items.map(() => null)),
    Effect.catchTag("Refusal", () => alone),
  );
});

/**
 * With a rule of the site each gets a batch of its own from the beginning, because the rule may look
 * at those before it. Only those that `belong` together share one.
 */
const doInTurn = Effect.fnUntraced(function* <Item, R>(
  { name }: Collection,
  items: readonly Item[],
  work: (items: readonly Item[]) => Effect.Effect<void, Refusal | SqlError, R>,
  belong: (one: Item, other: Item) => boolean = () => false,
): Effect.fn.Return<Outcomes, SqlError, R | Call> {
  if (!(yield* hasCheck(name))) return yield* doTogether(items, work);
  let groups: readonly (readonly Item[])[] = [];
  for (const item of items) {
    const isIts = (group: readonly Item[]) => group.some((one) => belong(one, item));
    groups = [...groups.filter((group) => !isIts(group)), [...groups.filter(isIts).flat(), item]];
  }
  const outcomes = new Map<Item, Outcomes[number]>();
  for (const group of groups) {
    const found = yield* doTogether(group, work);
    for (const [at, item] of group.entries()) outcomes.set(item, found[at] ?? null);
  }
  return items.map((item) => outcomes.get(item) ?? null);
});

const outcomeOf = <R>(work: Effect.Effect<void, Refusal | SqlError, R>) =>
  work.pipe(
    Effect.as<Outcomes[number]>(null),
    Effect.catchTag("Refusal", ({ code, message }) =>
      Effect.succeed<Outcomes[number]>({ message, isStaffs: code === "condition" }),
    ),
  );

type ToSave = ImportInput<"import.save">["entries"];

/** Whether one of two rows points at the other, so that it can't be there without it. */
const findPointing = Effect.fnUntraced(function* (collection: Collection, toSave: ToSave) {
  const fields = fieldsOf(collection.definition);
  const pointsAt = new Map(
    yield* Effect.forEach(toSave, ({ entry: { id, languages } }) =>
      Effect.map(readGiven(fields, languages[0]?.values ?? {}), ({ stored }) => {
        const own = referencesIn(fields, stored).filter(({ to }) => to === collection.name);
        return [id, new Set(own.map((reference) => reference.id))] as const;
      }),
    ),
  );
  return ({ entry: one }: ToSave[number], { entry: other }: ToSave[number]) =>
    pointsAt.get(one.id)?.has(other.id) === true || pointsAt.get(other.id)?.has(one.id) === true;
});

const saveDrafts = Effect.fnUntraced(function* (collection: Collection, toSave: ToSave) {
  const entries = toSave.map(({ entry }) => entry);
  const known = yield* findImported(
    collection,
    entries.map(({ id }) => id),
  );
  const before = yield* readEntries(collection.name, [...known.keys()]);
  for (const [id, revision] of known)
    if (before.get(id)?.revision !== revision) return yield* changedImport(collection.name);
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
  const also = [
    yield* rememberImported(
      collection,
      toSave.map(({ entry: { id }, source }) => ({ id, source })),
    ),
    ...(yield* keepOldPaths(collection.name, entries)),
  ];
  const prices = entries.flatMap(({ id, prices: written = [] }) =>
    written.map((price) => ({ product: id, ...price })),
  );
  yield* transaction(
    Effect.gen(function* () {
      yield* storeDrafts(collection, drafts, also, "import");
      if (prices.length) yield* tell(goods, "priced", { prices });
    }),
  );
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
  // A draft may be unfinished, so nobody asks the site about it.
  if (isContent(collection.definition))
    return yield* doTogether(
      entries,
      saveIn(wholeOf(collection), (some) => saveDrafts(collection, some)),
    );
  return yield* doInTurn(
    collection,
    entries,
    saveIn(wholeOf(collection), (some) => saveRecords(collection, some)),
    yield* findPointing(collection, entries),
  );
});

export const publishImported = Effect.fn("data.publishImported")(function* ({
  run,
  collection: name,
  entries,
}: ImportInput<"import.publish">) {
  const collection = yield* findCollection(name);
  return yield* doInTurn(
    collection,
    entries,
    Effect.fnUntraced(function* (some) {
      const ids = some.map(({ id }) => id);
      const saving = yield* inRun({ thing: wholeOf(collection), run, step: "publish", ids });
      if (isModerated(collection)) {
        return yield* saving(
          transaction(
            Effect.gen(function* () {
              const owned = yield* findImported(collection, ids);
              if (ids.some((id) => !owned.has(id))) return yield* changedImport(name);
              yield* approve(collection, ids);
            }),
          ),
        );
      }
      const owned = yield* findImported(collection, ids);
      const drafts = [];
      for (const { id, languages, publishedAt } of some) {
        const revision = owned.get(id);
        if (revision === undefined) return yield* changedImport(name);
        drafts.push({ collection: name, id, languages, revision, imported: { publishedAt } });
      }
      yield* saving(publishTogether(collection, drafts));
    }),
  );
});
