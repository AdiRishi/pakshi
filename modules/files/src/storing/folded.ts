import { foldText } from "@repo/definition";
import { Database, rowsOf, transaction } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";

import { contents } from "./stored.ts";

type Alt = (typeof contents)["alt"]["Type"];

/** Folding keeps the languages, so two descriptions can be joined before or after it. */
export const foldedAlt = (alt: Alt): Alt =>
  Object.fromEntries(Object.entries(alt).map(([language, words]) => [language, foldText(words)]));

/** What staff find a file by, as `folded` has it. */
export const foldedFile = ({ name, alt }: { readonly name: string; readonly alt: Alt }) =>
  JSON.stringify({ name: foldText(name), alt: foldedAlt(alt) });

const atOnce = 500;
const readUnfolded = rowsOf(
  Schema.Struct({ id: Schema.String, ...Struct.pick(contents, ["name", "alt"]) }),
);

/** Folds what an earlier Runtime wrote, or a backup of one. */
export const prepareFiles = Effect.fn("files.prepare")(function* () {
  const { sql } = yield* Database;
  const foldSome = Effect.gen(function* () {
    const rows = yield* readUnfolded(
      sql`SELECT id, name, alt FROM files WHERE folded IS NULL LIMIT ${atOnce}`,
    );
    if (!rows.length) return 0;
    const folded = rows.map(({ id, ...file }) => [id, foldedFile(file)]);
    yield* sql`UPDATE files SET folded = f.value ->> 1 FROM json_each(${JSON.stringify(folded)}) f
      WHERE files.id = f.value ->> 0`;
    return rows.length;
  }).pipe(transaction);
  while ((yield* foldSome) === atOnce);
}, Effect.orDie);
