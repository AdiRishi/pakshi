import type { DatabaseError, FileError } from "@pakshi/runtime";
import type { PreviewImages } from "@repo/media-contract/site";
import type { SQL } from "drizzle-orm";
import type { SQLiteColumn } from "drizzle-orm/sqlite-core";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";

export type { PreviewImages } from "@repo/media-contract/site";

/** The image library, for modules whose pages show images. */
export class Media extends Context.Service<
  Media,
  {
    /** Which of these IDs are not in the library. */
    readonly missing: (ids: readonly string[]) => Effect.Effect<ReadonlySet<string>, DatabaseError>;
    /** Small copies to embed in one private page, up to a fixed total size. */
    readonly preview: (
      ids: readonly string[],
    ) => Effect.Effect<PreviewImages, DatabaseError | FileError>;
    /**
     * Makes images public for as long as a condition over the caller's own tables holds. It
     * receives the image's ID column. Call it once, while the module is built.
     */
    readonly showWhile: (shown: (image: SQLiteColumn) => SQL) => void;
  }
>()("media/Media") {}
