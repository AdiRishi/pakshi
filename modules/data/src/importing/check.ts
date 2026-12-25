import type { StoredFile, StoredImage } from "@repo/definition";
import { readGiven } from "@repo/fields";
import { Files } from "@repo/files";
import { Call, type Refusal } from "@repo/runtime";
import * as Effect from "effect/Effect";

import type { ImportedEntry, ImportInput } from "../contract/importing.ts";
import { chooseAddresses } from "../publishing/addresses.ts";
import { finished } from "../publishing/publish.ts";
import { valuesIn } from "../publishing/values-in.ts";
import { findOwner } from "../publishing/who-has-it.ts";
import { Collections, findCollection } from "../schema/collections.ts";
import { fieldsOf, isContent, type Collection } from "../schema/layout.ts";
import { referencesIn, type Reference } from "../titles/references.ts";
import { titlesOf } from "../titles/title.ts";
import { readNew } from "../writing/read-values.ts";
import { findTakenPaths } from "./old-paths.ts";
import { checkRecord } from "./records.ts";
import { draftOf } from "./save.ts";
import { listImported } from "./standing.ts";

const linesOf = ({ message }: Refusal) => message.split("\n");

const checkEntry = Effect.fnUntraced(function* (
  collection: Collection,
  entry: ImportedEntry,
  willBePublished: boolean,
) {
  const { name } = collection;
  const { languages: known } = (yield* Call).release.definition;
  const taken = (yield* findTakenPaths({ collection: name }, entry)).map(
    (path) => `The old address ${path} leads to another entry already.`,
  );
  const draft = yield* draftOf(collection, entry);
  const languages = entry.languages.map(({ language }) => language);
  const references = languages.flatMap((language) =>
    referencesIn(fieldsOf(collection.definition), valuesIn(collection, draft, language, known[0])),
  );
  const missing = yield* findMissing(references);
  if (!willBePublished) return { problems: taken, missing };

  const problems = yield* finished(collection, draft, languages).pipe(
    Effect.flatMap((values) => chooseAddresses(collection, entry.id, values)),
    Effect.flatMap((addresses) => findOwner({ collection: name, id: entry.id }, addresses)),
    Effect.map((owner) =>
      owner ? [`Another entry has the address "${owner.slug}", or had it before.`] : [],
    ),
    Effect.catchTag("Refusal", (refusal) => Effect.succeed(linesOf(refusal))),
  );
  return { problems: [...taken, ...problems], missing };
});

const checkRow = Effect.fnUntraced(function* (collection: Collection, entry: ImportedEntry) {
  const [known] = yield* listImported(collection, entry.id);
  // It stays as it is, whatever the file says.
  if (known?.isStaffs) return { problems: [], missing: [] };
  const fields = fieldsOf(collection.definition);
  const values = entry.languages[0]?.values ?? {};
  const { stored } = yield* readGiven(fields, values);
  const missing = yield* findMissing(referencesIn(fields, stored));
  // The database would only say again that it points at nothing.
  const check = missing.length
    ? readNew(collection, { id: entry.id, values, accountId: null })
    : checkRecord(collection, entry, known !== undefined);
  const problems = yield* check.pipe(
    Effect.as<readonly string[]>([]),
    Effect.catchTag("Refusal", (refusal) => Effect.succeed(linesOf(refusal))),
  );
  return { problems, missing };
});

/** Those that point at nothing. */
const findMissing = Effect.fnUntraced(function* (references: readonly Reference[]) {
  const { languages } = (yield* Call).release.definition;
  const found = yield* titlesOf(yield* (yield* Collections).all, references, languages[0]);
  return references.filter(
    ({ to, id }) => !found.some((one) => one.collection === to && one.id === id),
  );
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
    announced.map((file): [string, StoredFile & Pick<StoredImage, "width" | "height">] => [
      file.id,
      { ...file, url: "", name: file.id },
    ]),
  );
  return yield* Effect.forEach(entries, (entry) =>
    (isContent(collection.definition)
      ? checkEntry(collection, entry, publish)
      : checkRow(collection, entry)
    ).pipe(
      Effect.catchTag("Refusal", (refusal) =>
        Effect.succeed({ problems: linesOf(refusal), missing: [] }),
      ),
    ),
  ).pipe(
    // They are uploaded once everything is right, so nothing can look them up yet.
    Effect.provideService(Files, {
      ...files,
      describe: () => Effect.succeed(coming),
      use: () => [],
    }),
  );
});
