import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Schema from "effect/Schema";

export class NotUtf8 extends Schema.TaggedError<NotUtf8, { readonly brand: unique symbol }>(
  "@pakshi/cli/NotUtf8",
)("NotUtf8", {}) {
  override get message() {
    return 'isn\'t written in UTF-8, so its letters would be lost. Save it as "CSV UTF-8" in Excel, or as UTF-8 in any other program.';
  }
}

/** The text of a file. One in another encoding is refused, because nobody can know which it is. */
export const readText = Effect.fnUntraced(function* (path: string) {
  const bytes = yield* (yield* FileSystem.FileSystem).readFile(path);
  const text = yield* Effect.try({
    try: () => new TextDecoder("utf-8", { fatal: true }).decode(bytes),
    catch: () => new NotUtf8(),
  });
  // UTF-16 without a mark at its start is valid here, with one of these beside each letter.
  return text.includes("\0") ? yield* new NotUtf8() : text;
});
