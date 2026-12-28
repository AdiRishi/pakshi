import { decodeInput } from "@repo/module/contract";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

import type { ImportName } from "./entry-id.ts";
import { readText } from "./read-text.ts";

const inOneLanguage = {
  fields: Schema.Record(Schema.String, Schema.Json),
  oldAddresses: Schema.optionalKey(Schema.Array(Schema.String)),
  seo: Schema.optionalKey(
    Schema.Struct({
      title: Schema.optionalKey(Schema.String),
      description: Schema.optionalKey(Schema.String),
    }),
  ),
};
/** One entry of the old website, as a file holds it. */
const EntryFile = Schema.Struct({
  ...inOneLanguage,
  /** The first language of the site, unless this names another. */
  language: Schema.optionalKey(Schema.String),
  publishedAt: Schema.optionalKey(Schema.String),
  translations: Schema.optionalKey(Schema.Record(Schema.String, Schema.Struct(inOneLanguage))),
});
export type EntryFile = typeof EntryFile.Type;
const decode = decodeInput(Schema.fromJsonString(EntryFile));

export interface NamedEntry {
  /** What tells it from the others: the name of its file without `.json`, or the key of its row. */
  readonly name: ImportName;
  /** What the command calls it, where its name has the address of somebody. */
  readonly shownAs?: string;
  /** Where it is, for messages. */
  readonly file: string;
  readonly entry: EntryFile;
  /** The email address of whom a record belongs to, or `null` for nobody. */
  readonly account?: string | null;
}
export interface Mistake {
  readonly file: string;
  readonly text: string;
}

export class FolderUnreadable extends Schema.TaggedError<
  FolderUnreadable,
  { readonly brand: unique symbol }
>("@pakshi/cli/FolderUnreadable")("FolderUnreadable", { folder: Schema.String }) {
  override get message() {
    return `${this.folder} has no entries. Write one .json file for each, with { "fields": { ... } }.`;
  }
}

/** Every `.json` file directly in the folder, and what is wrong with those that can't be read. */
export const readFolder = Effect.fnUntraced(function* (folder: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const unreadable = () => new FolderUnreadable({ folder });
  const files = (yield* fs.readDirectory(folder).pipe(Effect.mapError(unreadable)))
    .filter((file) => file.endsWith(".json"))
    .toSorted();
  if (!files.length) return yield* unreadable();
  const entries: NamedEntry[] = [];
  const mistakes: Mistake[] = [];
  for (const file of files)
    yield* readText(path.join(folder, file)).pipe(
      Effect.flatMap(decode),
      Effect.match({
        onSuccess: (entry) =>
          void entries.push({ name: file.slice(0, -".json".length), file, entry }),
        onFailure: ({ message }) =>
          void mistakes.push(...message.split("\n").map((text) => ({ file, text }))),
      }),
    );
  return { entries, mistakes };
});

/** What an entry says in each language. The first one shares what isn't translated. */
export const languagesOf = ({ language, translations = {}, ...own }: EntryFile, first: string) => [
  { language: language ?? first, ...own },
  ...Object.entries(translations).map(([other, words]) => ({ language: other, ...words })),
];
