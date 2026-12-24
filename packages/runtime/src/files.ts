import type { R2ObjectBody } from "@cloudflare/workers-types";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

export class FileError extends Schema.TaggedError<FileError, { readonly brand: unique symbol }>()(
  "FileError",
  { message: Schema.String },
) {}

/**
 * The environment's private bucket. Each module has its own keys and cannot reach another's.
 * Backups include every file.
 * Nothing here has a public address, so a module serves its files through its own requests.
 */
export class Files extends Context.Service<
  Files,
  {
    readonly put: (key: string, body: Uint8Array) => Effect.Effect<void, FileError>;
    readonly get: (key: string) => Effect.Effect<R2ObjectBody | null, FileError>;
    /** A key that does not exist is ignored. */
    readonly delete: (keys: readonly string[]) => Effect.Effect<void, FileError>;
  }
>()("runtime/Files") {}
