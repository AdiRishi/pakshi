import type { R2ObjectBody } from "@cloudflare/workers-types";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

export class FileError extends Schema.TaggedError<FileError, { readonly brand: unique symbol }>()(
  "FileError",
  { message: Schema.String },
) {}

export interface FilePart {
  readonly offset: number;
  readonly length: number;
}

/**
 * The environment's private bucket. Each module has its own keys and cannot reach another's.
 * Backups include every file.
 * Nothing here has a public address, so a module serves its files through its own requests.
 */
export class Files extends Context.Service<
  Files,
  {
    readonly put: (key: string, body: Uint8Array) => Effect.Effect<void, FileError>;
    /** `part` reads only some of the bytes, for a player that seeks. */
    readonly get: (key: string, part?: FilePart) => Effect.Effect<R2ObjectBody | null, FileError>;
    /** A key that does not exist is ignored. */
    readonly delete: (keys: readonly string[]) => Effect.Effect<void, FileError>;
    /**
     * Stores a file that is too large for one request. Every part except the last has the same size
     * of at least 5 MiB. The file exists once `finish` is done.
     */
    readonly multipart: {
      /** Answers with the ID of the upload, which the other functions need. */
      readonly start: (key: string) => Effect.Effect<string, FileError>;
      /** Parts count from 1. Sending one again replaces it. Answers with its tag. */
      readonly put: (
        key: string,
        upload: string,
        part: number,
        body: Uint8Array,
      ) => Effect.Effect<string, FileError>;
      /** `tags` are those of all parts, in order. */
      readonly finish: (
        key: string,
        upload: string,
        tags: readonly string[],
      ) => Effect.Effect<void, FileError>;
      readonly cancel: (key: string, upload: string) => Effect.Effect<void, FileError>;
    };
  }
>()("runtime/Files") {}
