import { readGiven, type Stored } from "@repo/fields";
import { type DescribedFile, Files } from "@repo/files";
import { Call, Database, type Refusal } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

import type { ImportedEntry, ImportInput, ImportOutput } from "../contract/importing.ts";
import { chooseAddresses } from "../publishing/addresses.ts";
import { finished } from "../publishing/finished.ts";
import { valuesIn } from "../publishing/values-in.ts";
import { findOwners } from "../publishing/who-has-it.ts";
import { Collections, findCollection } from "../schema/collections.ts";
import { fieldsOf, isContent, type Collection } from "../schema/layout.ts";
import { identifier } from "../schema/text.ts";
import { referencesIn, type Reference } from "../titles/references.ts";
import { readNew } from "../writing/read-values.ts";
import { findTakenPaths } from "./old-paths.ts";
import { checkRecord } from "./records.ts";
import { draftOf } from "./save.ts";
import { listImported } from "./standing.ts";

type Problem = ImportOutput<"import.check">[number]["problems"][number];

/** One for each line that the author reads. A refusal of fields has a line for each of its problems. */
const linesOf = ({ message, problems = [] }: Refusal) =>
  message
    .split("\n")
    .map((text, index): Problem => ({ field: problems[index]?.field ?? null, text }));
/** What no field is to blame for. */
const alone = (text: string): Problem => ({ field: null, text });

const queriesAtOnce = 6;

interface Looked {
  readonly references: readonly Reference[];
  /** What would be published in each language. */
  readonly values: ReadonlyMap<string, Stored>;
  readonly problems: readonly Problem[];
}

/** What only this entry says, before anything is compared with other entries. */
const lookAt = Effect.fnUntraced(function* (
  collection: Collection,
  entry: ImportedEntry,
  willBePublished: boolean,
) {
  const [first] = (yield* Call).release.definition.languages;
  const draft = yield* draftOf(collection, entry);
  const languages = entry.languages.map(({ language }) => language);
  const references = languages.flatMap((language) =>
    referencesIn(fieldsOf(collection.definition), valuesIn(collection, draft, language, first)),
  );
  const found: Looked = { references, values: new Map(), problems: [] };
  if (!willBePublished) return found;
  return yield* finished(collection, draft, languages).pipe(
    Effect.map((values): Looked => ({ ...found, values })),
    Effect.catchTag("Refusal", (refusal) =>
      Effect.succeed<Looked>({ ...found, problems: linesOf(refusal) }),
    ),
  );
});

const checkEntries = Effect.fnUntraced(function* (
  collection: Collection,
  entries: readonly ImportedEntry[],
  willBePublished: boolean,
) {
  const { name } = collection;
  const takenBy = yield* findTakenPaths(name, entries);
  const looked = yield* Effect.forEach(
    entries,
    (entry) =>
      lookAt(collection, entry, willBePublished).pipe(
        Effect.catchTag("Refusal", (refusal) =>
          Effect.succeed<Looked>({
            references: [],
            values: new Map(),
            problems: linesOf(refusal),
          }),
        ),
        Effect.map((found) => ({ entry, ...found })),
      ),
    { concurrency: queriesAtOnce },
  );
  const isMissing = yield* findMissing(looked.flatMap(({ references }) => references));
  const addresses = yield* chooseAddresses(
    collection,
    looked.map(({ entry: { id }, values }) => ({ id, values })),
  );
  const owners = yield* findOwners(name, addresses);
  return looked.map(({ entry, references, problems }) => ({
    problems: [
      ...takenBy(entry).map((path) =>
        alone(`The old address ${path} leads to another entry already.`),
      ),
      ...problems,
      ...owners
        .filter(({ wantedBy }) => wantedBy === entry.id)
        .map(({ slug }) => alone(`Another entry has the address "${slug}", or had it before.`)),
    ],
    missing: references.filter(isMissing),
  }));
});

const checkRow = Effect.fnUntraced(function* (collection: Collection, entry: ImportedEntry) {
  const [known] = yield* listImported(collection, [entry.id]);
  // It stays as it is, whatever the file says.
  if (known?.isStaffs) return { problems: [], missing: [] };
  const fields = fieldsOf(collection.definition);
  const values = entry.languages[0]?.values ?? {};
  const { stored } = yield* readGiven(fields, values);
  const references = referencesIn(fields, stored);
  const missing = references.filter(yield* findMissing(references));
  // The database would only say again that it points at nothing.
  const check = missing.length
    ? readNew(collection, { id: entry.id, values, accountId: null })
    : checkRecord(collection, entry, known !== undefined);
  const problems = yield* check.pipe(
    Effect.as<readonly Problem[]>([]),
    Effect.catchTag("Refusal", (refusal) => Effect.succeed(linesOf(refusal))),
  );
  return { problems, missing };
});

/** Says which of these point at nothing, also in a collection that staff don't see. */
const findMissing = Effect.fnUntraced(function* (references: readonly Reference[]) {
  const { batch, sql } = yield* Database;
  const collections = yield* (yield* Collections).all;
  const wanted = [...Map.groupBy(references, ({ to }) => to)].flatMap(([to, some]) => {
    const collection = collections.get(to);
    return collection ? [{ collection, ids: JSON.stringify(some.map(({ id }) => id)) }] : [];
  });
  const found = wanted.length
    ? yield* batch(
        wanted.map(({ collection: { name, table, definition }, ids }) =>
          isContent(definition)
            ? sql<{ id: string }>`SELECT id FROM pakshi_entries WHERE collection = ${name}
                AND deleted_at IS NULL AND id IN (SELECT value FROM json_each(${ids}))`
            : sql.unsafe<{ id: string }>(
                `SELECT id FROM ${identifier(table)}
                  WHERE deleted_at IS NULL AND id IN (SELECT value FROM json_each(?))`,
                [ids],
              ),
        ),
      ).pipe(Effect.catchTag("RuleBroken", Effect.die))
    : [];
  const there = new Set(
    wanted.flatMap(({ collection }, index) =>
      (found[index] ?? []).map(({ id }) => `${collection.name}/${id}`),
    ),
  );
  return ({ to, id }: Reference) => !there.has(`${to}/${id}`);
});

/** Looks for everything that would stop an import, with the rules that staff have in Studio. */
export const checkImport = Effect.fn("data.checkImport")(function* ({
  collection: name,
  entries,
  files: announced,
  publish,
}: ImportInput<"import.check">) {
  const collection = yield* findCollection(name);
  const files = yield* Files;
  const coming = new Map(
    announced.map((file): [string, DescribedFile] => [
      file.id,
      {
        ...file,
        url: "",
        name: file.id,
        focus: { x: 0.5, y: 0.5 },
        alt: {},
        isInLibrary: false,
        addedAt: 0,
        replacedAt: null,
      },
    ]),
  );
  const check = isContent(collection.definition)
    ? checkEntries(collection, entries, publish)
    : Effect.forEach(
        entries,
        (entry) =>
          checkRow(collection, entry).pipe(
            Effect.catchTag("Refusal", (refusal) =>
              Effect.succeed({ problems: linesOf(refusal), missing: [] }),
            ),
          ),
        { concurrency: queriesAtOnce },
      );
  return yield* check.pipe(
    // They are uploaded once everything is right, so nothing can look them up yet.
    Effect.provideService(Files, {
      ...files,
      describe: () => Effect.succeed(coming),
      use: () => [],
    }),
  );
});
