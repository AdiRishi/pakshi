import { readGiven, type Stored } from "@repo/fields";
import { type DescribedFile, Files } from "@repo/files";
import { Call, Database, isOneOf, type Refusal, rowsOf } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { hadNoAnswer, refusalOf } from "../checks/ask-site.ts";
import { findRefused } from "../checks/content.ts";
import type { ImportedEntry, ImportInput, ImportOutput } from "../contract/importing.ts";
import { chooseAddresses } from "../publishing/addresses.ts";
import { type Draft, emptyDraft } from "../publishing/draft.ts";
import { finished } from "../publishing/finished.ts";
import { valuesIn } from "../publishing/values-in.ts";
import { findOwners } from "../publishing/who-has-it.ts";
import { Collections, findCollection } from "../schema/collections.ts";
import { fieldsOf, isContent, type Collection } from "../schema/layout.ts";
import { people, referencesIn, type Reference } from "../titles/references.ts";
import { readNew } from "../writing/read-values.ts";
import { checkOldPaths } from "./old-paths.ts";
import { savePerson } from "./people.ts";
import { checkRecord, findRefusedRows, undone } from "./records.ts";
import { draftOf } from "./save.ts";
import { listImported } from "./standing.ts";

type Checked = ImportOutput<"import.check">[number];
type Problem = Checked["problems"][number];

/** What no field is to blame for. */
const alone = (text: string): Problem => ({ field: null, text });
const problemsOf = ({ message, problems = [] }: Refusal) =>
  problems.length
    ? problems.map(({ field, wrong = message }): Problem => ({ field, text: wrong }))
    : [alone(message)];

const nothingFound: Checked = { problems: [], remarks: [], missing: [] };

const queriesAtOnce = 6;

interface Looked {
  readonly references: readonly Reference[];
  /** What would be published in each language. */
  readonly values: ReadonlyMap<string, Stored>;
  readonly draft: Draft;
  readonly problems: readonly Problem[];
}

/** What only this entry says, before anything is compared with other entries. */
const lookAt = Effect.fnUntraced(function* (
  collection: Collection,
  entry: ImportedEntry,
  willBePublished: boolean,
) {
  const { languages: known } = (yield* Call).release.definition;
  const draft = yield* draftOf(collection, entry);
  const languages = entry.languages.map(({ language }) => language);
  const references = languages.flatMap((language) =>
    referencesIn(fieldsOf(collection.definition), valuesIn(collection, draft, language, known)),
  );
  const found: Looked = { references, values: new Map(), draft, problems: [] };
  if (!willBePublished) return found;
  return yield* finished(collection, draft, languages).pipe(
    Effect.map((values): Looked => ({ ...found, values })),
    Effect.catchTag("Refusal", (refusal) =>
      Effect.succeed<Looked>({ ...found, problems: problemsOf(refusal) }),
    ),
  );
});

const checkEntries = Effect.fnUntraced(function* (
  collection: Collection,
  entries: readonly ImportedEntry[],
  willBePublished: boolean,
) {
  const { name } = collection;
  const checkPaths = yield* checkOldPaths(name, entries);
  const looked = yield* Effect.forEach(
    entries,
    (entry) =>
      lookAt(collection, entry, willBePublished).pipe(
        Effect.catchTag("Refusal", (refusal) =>
          Effect.succeed<Looked>({
            references: [],
            values: new Map(),
            draft: emptyDraft,
            problems: problemsOf(refusal),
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
  const ready = looked.filter(({ problems }) => willBePublished && !problems.length);
  const refused = new Map<string, readonly Problem[]>();
  for (const { entry, values, draft } of ready) {
    const { id } = entry;
    const found = yield* findRefused(collection, { id, values, out: draft });
    if (found.length) refused.set(id, problemsOf(yield* refusalOf(collection, found)));
  }
  return looked.map(({ entry, references, problems }): Checked => ({
    remarks: checkPaths(entry).remarks,
    problems: [
      ...checkPaths(entry).problems.map(alone),
      ...problems,
      ...(willBePublished ? (entry.prices ?? []) : []).flatMap(({ price }, place) =>
        price ? [] : [{ field: "variants", text: `variants.${place + 1}.price is required.` }],
      ),
      ...owners
        .filter(({ wantedBy }) => wantedBy === entry.id)
        .map(({ slug }) => alone(`Another entry has the address "${slug}", or had it before.`)),
      ...(refused.get(entry.id) ?? []),
    ],
    missing: references.filter(isMissing),
  }));
});

const checkRow = Effect.fnUntraced(function* (collection: Collection, entry: ImportedEntry) {
  const [known] = yield* listImported(collection, [entry.id]);
  // It stays as it is, whatever the file says.
  if (known?.isStaffs) return { ...nothingFound, isStaffs: true };
  const fields = fieldsOf(collection.definition);
  const values = entry.languages[0]?.values ?? {};
  const { stored } = yield* readGiven(fields, values);
  // A person is named by their address, and whoever isn't there yet comes along with the record.
  const references = referencesIn(fields, stored).filter(({ to }) => to !== people);
  const missing = references.filter(yield* findMissing(references));
  // The database would only say again that it points at nothing.
  const check = missing.length
    ? readNew(collection, { id: entry.id, values, accountId: null })
    : checkRecord(collection, entry);
  const problems = yield* check.pipe(
    Effect.as<readonly Problem[]>([]),
    Effect.catchTag("Refusal", (refusal) => Effect.succeed(problemsOf(refusal))),
  );
  return { ...nothingFound, problems, missing, isStaffs: false };
});

/** The site has no rule of its own for people. */
const checkPerson = Effect.fnUntraced(
  function* (entry: ImportedEntry) {
    const { isSame } = yield* undone(savePerson(entry));
    return { ...nothingFound, isSame };
  },
  Effect.catchTag("Refusal", (refusal) =>
    Effect.succeed({ ...nothingFound, problems: problemsOf(refusal) }),
  ),
);

const readIds = rowsOf(Schema.Struct({ id: Schema.String }));

/** Says which of these point at nothing, also in a collection that staff don't see. */
const findMissing = Effect.fnUntraced(function* (references: readonly Reference[]) {
  const { sql } = yield* Database;
  const collections = yield* (yield* Collections).all;
  const there = new Set<string>();
  for (const [to, some] of Map.groupBy(references, (one) => one.to)) {
    const collection = collections.get(to);
    if (!collection) continue;
    const isAsked = isOneOf(
      sql,
      "id",
      some.map(({ id }) => id),
    );
    const found = yield* readIds(
      isContent(collection.definition)
        ? sql`SELECT id FROM pakshi_entries
            WHERE collection = ${to} AND deleted_at IS NULL AND ${isAsked}`
        : sql`SELECT id FROM ${sql(collection.table)} WHERE deleted_at IS NULL AND ${isAsked}`,
    );
    for (const { id } of found) there.add(`${to}/${id}`);
  }
  return ({ to, id }: Reference) => !there.has(`${to}/${id}`);
});

/** What the rule of the site says about a row. If it doesn't answer, nobody can say that all is right. */
const askAbout = Effect.fnUntraced(
  function* (collection: Collection, entry: ImportedEntry) {
    const [refused = []] = yield* findRefusedRows(collection, [entry]);
    return refused.length ? problemsOf(yield* refusalOf(collection, refused)) : [];
  },
  Effect.catchTag("Refusal", (refusal) =>
    hadNoAnswer(refusal) ? Effect.fail(refusal) : Effect.succeed(problemsOf(refusal)),
  ),
);

const checkRows = Effect.fnUntraced(function* (
  collection: Collection,
  entries: readonly ImportedEntry[],
) {
  const checked = yield* Effect.forEach(
    entries,
    (entry) =>
      checkRow(collection, entry).pipe(
        Effect.catchTag("Refusal", (refusal) =>
          Effect.succeed({
            ...nothingFound,
            problems: problemsOf(refusal),
            isStaffs: false,
          }),
        ),
      ),
    { concurrency: queriesAtOnce },
  );
  const looked: Checked[] = [];
  for (const [at, one] of checked.entries()) {
    const entry = entries[at];
    const own =
      entry && !one.problems.length && !one.isStaffs ? yield* askAbout(collection, entry) : [];
    looked.push({
      remarks: one.remarks,
      missing: one.missing,
      problems: [...one.problems, ...own],
    });
  }
  return looked;
});

/** Looks for everything that would stop an import, with the rules that staff have in Studio. */
export const checkImport = Effect.fn("data.checkImport")(function* ({
  collection: name,
  entries,
  files: announced,
  publish,
}: ImportInput<"import.check">) {
  if (name === people)
    return yield* Effect.forEach(entries, checkPerson, { concurrency: queriesAtOnce });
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
    : checkRows(collection, entries);
  return yield* check.pipe(
    // They are uploaded once everything is right, so nothing can look them up yet.
    Effect.provideService(Files, {
      ...files,
      describe: () => Effect.succeed(coming),
      use: () => [],
    }),
  );
});
