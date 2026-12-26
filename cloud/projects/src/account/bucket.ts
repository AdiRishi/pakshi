import type { CloudflareError } from "@repo/deploy/shared";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

/** The bucket with all builds, whichever way this program reaches it. */
export class Bucket extends Context.Service<
  Bucket,
  {
    /** A file, or `null`. */
    readonly read: (
      key: string,
    ) => Effect.Effect<
      { readonly bytes: Uint8Array; readonly etag: string } | null,
      CloudflareError
    >;
    readonly write: (key: string, body: Uint8Array) => Effect.Effect<void, CloudflareError>;
    /**
     * Writes a file only if nobody has written it since it was read with this `etag`, or at all for
     * `null`. `false` if somebody has.
     */
    readonly replace: (
      key: string,
      body: Uint8Array,
      etag: string | null,
    ) => Effect.Effect<boolean, CloudflareError>;
    readonly delete: (key: string) => Effect.Effect<void, CloudflareError>;
    /** The files whose key starts with `prefix`, each with the rest of its key. */
    readonly list: (
      prefix: string,
    ) => Effect.Effect<
      readonly { readonly key: string; readonly size: number; readonly writtenAt: number }[],
      CloudflareError
    >;
    /** The names of the folders in a folder, whose own key ends with a slash. */
    readonly listFolders: (folder: string) => Effect.Effect<readonly string[], CloudflareError>;
  }
>()("@repo/cloud-projects/Bucket") {}

export const readObject = (key: string) => Bucket.use((bucket) => bucket.read(key));
export const writeObject = (key: string, body: Uint8Array) =>
  Bucket.use((bucket) => bucket.write(key, body));
export const replaceObject = (key: string, body: Uint8Array, etag: string | null) =>
  Bucket.use((bucket) => bucket.replace(key, body, etag));
export const deleteObject = (key: string) => Bucket.use((bucket) => bucket.delete(key));
export const listObjects = (prefix: string) => Bucket.use((bucket) => bucket.list(prefix));
export const listFolders = (folder: string) => Bucket.use((bucket) => bucket.listFolders(folder));

/** A file with JSON. Only this program writes it, so one that doesn't fit `schema` is our mistake. */
export function jsonObject<A>(key: string, schema: Schema.Codec<A, Schema.Json>) {
  const file = Schema.fromJsonString(schema);
  const encode = (value: A) =>
    Effect.map(Effect.orDie(Schema.encodeEffect(file)(value)), (text) =>
      new TextEncoder().encode(text),
    );
  const find = Effect.gen(function* () {
    const found = yield* readObject(key);
    if (!found) return null;
    const value = yield* Effect.orDie(
      Schema.decodeEffect(file)(new TextDecoder().decode(found.bytes)),
    );
    return { value, etag: found.etag };
  });
  return {
    /** With its `etag`, for `replace`. */
    find,
    read: Effect.map(find, (found) => found && found.value),
    write: (value: A) => Effect.flatMap(encode(value), (body) => writeObject(key, body)),
    replace: (value: A, etag: string | null) =>
      Effect.flatMap(encode(value), (body) => replaceObject(key, body, etag)),
  };
}
