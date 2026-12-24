import type { DatabaseError, FileError } from "@pakshi/runtime";
import type { ImageUse, PreviewImages } from "@repo/media-contract/site";
import type { SQL } from "drizzle-orm";
import type { SQLiteColumn } from "drizzle-orm/sqlite-core";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";

export type { ImageUse, PreviewImages } from "@repo/media-contract/site";

/** What a module does with images. Each condition is over its own tables, and gets an image's ID. */
export interface ImageUses {
  /** Makes an image public while it holds. */
  readonly public?: (image: SQLiteColumn) => SQL;
  /** Keeps an image from being deleted while it holds. A public one is always kept. */
  readonly needed: (image: SQLiteColumn) => SQL;
  /** Names up to ten of the places behind either condition, for staff who want to delete it. */
  readonly find: (image: string) => Effect.Effect<readonly ImageUse[], Error>;
}

/** An image that something is about to refer to. */
export interface WantedImage {
  readonly id: string;
}

/** The image library, for modules whose pages show images. */
export class Media extends Context.Service<
  Media,
  {
    /** Which of these IDs are not in the library. */
    readonly missing: (
      wanted: readonly WantedImage[],
    ) => Effect.Effect<ReadonlySet<string>, DatabaseError>;
    /**
     * Holds while all of these are in the library. Add it to the write that refers to them,
     * because staff can delete an image after `missing` has looked for it.
     */
    readonly present: (wanted: readonly WantedImage[]) => SQL;
    /** Small copies to embed in one private page, up to a fixed total size. */
    readonly preview: (
      ids: readonly string[],
    ) => Effect.Effect<PreviewImages, DatabaseError | FileError>;
    /** Says what the module does with images. Call it once, while the module is built. */
    readonly uses: (uses: ImageUses) => void;
  }
>()("media/Media") {}
